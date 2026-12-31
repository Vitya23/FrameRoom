// Friends use a separate, data-only WebRTC connection. No media or credentials in room advertisements.
(()=>{
'use strict';
const {random,to64,decode,encoder,EC,signature,digest,clean,valid,avatarSize,validAvatar,validArt,motionFrames,archives,credential,
  database,storeProfile,finishSession,seal,unseal,saveProfile,profile,hasWaitingPhone,movePhone}=window.createFrameProfiles();
const meshProfiles=(window.frameRoomMeshOnly===true||window.frameRoomHybrid===true);
const integrated=window.frameRoomFriends===true;
// iPhone and Android occupy the single phone slot. Only Android has a native bridge.
const accountPhone=!!(window.frameRoomAndroid||window.frameRoomPwa);
const standalone=meshProfiles&&!integrated;
const Network=window.FrameFriendNetwork;
const streamCode=id=>'pf4'+id;
const $=id=>document.getElementById(id);
const show=(id,yes)=>{$(id).hidden=!yes;};
const put=(id,s)=>{if($(id).textContent!==String(s))$(id).textContent=s;};
function el(p,tag,cls,label){
  const e=document.createElement(tag);if(cls)e.className=cls;
  if(label!==undefined)e.textContent=label;p.append(e);return e;
}
function button(p,name,handler,cls='',disabled=false){
  const b=el(p,'button',cls,name);b.type='button';b.disabled=disabled;b.onclick=handler;return b;
}
const formatCode=id=>id.toUpperCase().match(/.{1,8}/g).join('-');
const short=id=>formatCode(id).slice(-8);
const pair=(id,r)=>({id,name:r.name||'Профиль '+short(id)});
window.setupCircle=function(opts){
  let account=null,devices=null,voice=null,callTarget=null,previousTarget='',surface=null,shareDestination=null;
  let loginProbe=null,probeTimer,probeExpiry,activating=null,waitingPhone=false;
  const screenAudience=new Set();
  // WinForms renders its own cards. Web notifications remain permission-gated.
  const desktopCards=window.frameRoomDesktop===true&&!!window.chrome?.webview&&!window.frameRoomAndroid;
  const canNotify=()=>(window.FrameWeb?surface?.webEnabled():!!book?.alerts)&&myPresence()!=='dnd'&&
    (desktopCards?!!surface?.nativeNotice30:window.Notification?.permission==='granted');
  function desktopAlerts(on){
    if(!desktopCards||!me||!book||signingOut||typeof on!=='boolean')return false;
    book.alerts=on;book.desktopAlertsChosen=true;
    if(!on)clearChannelNotice();
    contacts();return true;
  }
  let me=null,book=null,net=null,room=null,screen='cast',editID='',timer,loading=false,enabled=false,discovery='',grant=null,watching=null;
  let phase='idle',count=0,isPaused=false,lastAd='';
  const available=new Map(),viewingFriends=new Set(),invited=new Map(),declined=new Set(),received=new Set();
  const entries=()=>book?Object.entries(book.contacts):[];
  const friends=()=>entries().filter(([,r])=>r.state==='friend');
  let mesh=null,meshId='',meshPresence='offline',meshPhase='',meshGeneration=0;
  const offlineMesh=Object.freeze({state:()=>({phase:'closed',call:'idle'})});
  let routes=null;
  const direct=id=>!window.frameRoomPwa&&!!book?.contacts[id]&&book.contacts[id].state==='friend'&&(integrated?book.contacts[id].handset===true:!!book.contacts[id].mesh);
  // Only the paired devices retain this credential. Provide views with a
  // boolean, never the addresses or secret stored in the authenticated book.
  function resumeEntry(value){
    if(typeof value?.secret!=='string'||!/^[0-9a-f]{64}$/.test(value.secret)||
       typeof value.list!=='string'||value.list.length>260||!Number.isSafeInteger(value.at)||value.at<=0)return null;
    return {secret:value.secret,list:value.list,at:value.at};
  }
  function savedMesh(id){
    return meshProfiles&&valid(id)&&id!==me?.id&&direct(id)&&book.contacts[id].mesh===true&&
      resumeEntry(book.contacts[id].meshResume);
  }
  const meshSaved=id=>!!savedMesh(id);
  function meshRecoveryList(preferred,confirmed){
    const list=[];
    if(window.frameRoomHybrid&&myPresence()==='invisible'&&!confirmed&&!meshId)return list;
    for(const [id] of friends()){
      const entry=savedMesh(id);
      if(entry)list.push({id,...entry});
    }
    // Keep a new grant visible to the transport before the first onState.
    const rank=id=>id===confirmed?3:id===preferred?2:id===meshId?1:0;
    return list.sort((a,b)=>rank(b.id)-rank(a.id)||b.at-a.at).slice(0,5);
  }
  const meshLink=id=>!direct(id)?null:integrated?routes?.current(id)||offlineMesh:id===meshId&&mesh?mesh:offlineMesh;
  const online=id=>{
    if(integrated&&routes?.known(id)){
      if(routes.online(id))return true;
      if(direct(id)||routes.mode!=='auto')return false;
    }
    return direct(id)?meshLink(id).state().phase==='online':!!net?.links.has(id);
  };
  let selectedFriends=[],linkSelection=null;
  // A public link is a distinct, opt-in destination. A missing private
  // target must never be interpreted as approval to publish by link.
  function canSelectLink(){
    return !!me&&prefs.privateOnly===false&&!room&&!callTarget&&!watching&&!grant&&!prepared&&!restoring&&
      !loading&&!signingOut&&!changingKey&&!busy()&&!voice?.busy()&&!voice?.scope()&&!$('pinBox').open&&
      [...$('target').options].some(option=>option.value==='link');
  }
  function selectedLink(key){
    return !!linkSelection&&linkSelection.key===key&&canSelectLink()&&$('target').value==='link'&&!target();
  }
  const target=()=>room||callTarget||($('target').value==='personal'&&selectedFriends.some(anyone)?
    shareDestination||{id:'personal',name:'Личный показ',theme:'sunset',open:false}:book?.rooms.find(r=>!r.voice&&r.id===$('target').value)||null);
  const busy=()=>['starting','paused','live'].includes(phase);
  // A private text may temporarily use the existing profile channel if
  // the automatic route stalls. Never dial, switch installations, relax a
  // transport policy or change the route of a file, call or Mesh contact.
  function alternateText(id,link){
    const saved=book?.contacts[id]?.meshResume;
    return integrated&&me&&anyone(id)&&!direct(id)&&!prefs.relayOnly&&routes?.mode==='auto'&&
      routes.known(id)&&routes.online(id)&&link?.dc.readyState==='open'&&link===net?.links.get(id)&&
      book.contacts[id].state==='friend'&&saved&&!!saved.secondary===link.secondary;
  }
  function personalText(id){
    const path=routes?.online(id)&&routes.current(id);
    const link=net?.links.get(id);
    if(path&&link?.textHold?.path===path&&performance.now()<link.textHold.until&&alternateText(id,link))return;
    return path;
  }
  function watchText(id,path,waiting,body){
    if(!me||!path||!anyone(id))return;
    const link=net?.links.get(id);
    const check=link?.dc===path?net.watchWake(id,waiting):null;
    if(body.a!==''||body.file||!['message','receipt'].includes(body.kind)||!alternateText(id,link))return check;
    const original=routes.current(id);
    return ()=>{
      if(!waiting())return;
      if(!alternateText(id,link)||routes.current(id)!==original)return check?.();
      if(path===original)link.textHold={path:original,until:performance.now()+12000};
      else if(path===link.dc)delete link.textHold;
      else return;
      net.quality.rerouted++;
      return true;
    };
  }
  const send=(id,m)=>{
    if(integrated){
      if(anyone(id)&&m.op==='chat'&&routes?.mode==='udp'&&!routes.online(id))return false;
      if(anyone(id)&&m.op==='chat'&&routes?.known(id)){
        const b=m.body?.body;
        // File requests follow the same route as their channel cards. A
        // separate Mesh text link may point to the other installation.
        // Every part must follow the file header. A hybrid contact can
        // otherwise receive the first pieces via a separate text route.
        const text=m.body?.op!=='channelFile'&&m.body?.op!=='part'&&
          (m.body?.op!=='begin'||b?.a===''&&!b.file&&['message','receipt'].includes(b.kind));
        const route=text&&personalText(id);
        if(route){
          // The message may have originated on the secondary installation
          // while Mesh is connected to the primary. ACKs carry only a tag.
          if(['ack','reject'].includes(m.body?.op))net?.standby.get(id)?.send(m);
          return route.send(m);
        }
        if(direct(id)||text&&routes.mode!=='auto')return false;
      }
      if(m.op==='remove'&&routes?.online(id))routes.current(id).send(m);
      return net?.send(id,m)===true;
    }
    if(!direct(id))return net?.send(id,m)===true;
    if(id!==meshId||!mesh||!['chat','presence','remove'].includes(m.op))return false;
    // Only direct text and receipts are supported by the handset. Decline
    // unsupported records locally so they cannot stall the delivery queue.
    if(m.op==='chat'&&m.body?.op==='begin'){
      const b=m.body.body;
      if(b?.a!==''||b.file||!['message','receipt'].includes(b?.kind)){
        queueMicrotask(()=>surface?.receive(id,{op:'reject',tag:m.body.tag}));
        return true;
      }
    }
    return mesh.send(m);
  };
  const anyone=(id)=>book.contacts[id]?.state==='friend';
  // Presence is an indication for friends. It never changes the transport
  // or the permissions for messages, media, invitations and group members.
  const choices=['online','away','dnd','invisible'];
  const myPresence=()=>choices.includes(book?.presence)?book.presence:'online';
  const publicPresence=()=>myPresence()==='invisible'?'offline':myPresence();
  const presenceOf=id=>!integrated&&direct(id)?id===meshId?meshPresence:'offline':routes?.presence(id)??net?.links.get(id)?.presence??'offline';
  function sendPresence(id){
    routes?.announce(id);
    if(!integrated&&direct(id)){send(id,{op:'presence',presence:publicPresence()});return;}
    const link=net?.links.get(id);
    if(link&&anyone(id))link.retryPresence=!send(id,{op:'presence',presence:publicPresence()});
  }
  function setPresence(value){
    if(!me||!book||!choices.includes(value))return false;
    if(value===myPresence())return true;
    book.presence=value;save();surface?.pushChanged?.();
    if(integrated&&value!=='invisible'){routes?.restore();for(const [id] of friends())routes?.hello(id);}
    if(window.frameRoomHybrid&&value==='invisible'&&mesh?.state().automatic&&!meshId)mesh.close();
    if(value==='dnd'){clearChannelNotice();window.FrameAndroid?.privateNotice?.('clear');}
    if(value==='invisible'){clearChannelNotice();net?.sweepGroups(Date.now());}
    for(const [id] of friends()){sendPresence(id);portraitChanged(id);}
    draw();return true;
  }
  function receivePresence(id,value){
    if(!integrated&&direct(id)){
      if(id===meshId&&meshPresence!==value&&['online','away','dnd','offline'].includes(value)){meshPresence=value;draw();}
      return;
    }
    const link=net?.links.get(id);
    if(!link||link.presence===value||!['online','away','dnd','offline'].includes(value))return;
    link.presence=value;draw();
  }
  function flash(head,detail='',action='',fn=()=>{},notify=false){
    clearTimeout(timer);put('flashHead',head);put('flashText',detail);
    show('flashText',!!detail);show('flashAction',!!action);put('flashAction',action);
    $('flashAction').onclick=()=>{show('flash',false);fn();};
    const parent=document.activeElement?.closest('dialog[open]')||[...document.querySelectorAll('dialog[open]')].pop()||document.body;
    if($('flash').parentElement!==parent)parent.append($('flash'));
    show('flash',true);timer=setTimeout(()=>show('flash',false),head==='Теперь вы друзья'?2600:action?17500:5100);
    if(notify&&!window.FrameWeb&&!window.frameRoomAndroid&&canNotify()&&
        (document.hidden||!document.hasFocus())){
      try{
        const current=surface;
        // The confirmation code belongs to the authenticated request screen.
        // Even an opted-in preview on the auxiliary desktop receives only a name.
        const request=action==='Заявки',cut=request?detail.lastIndexOf(' · '):-1;
        const n=current?.nativeNotice30?.('event',{label:request?'Заявка в друзья':'Событие FrameRoom',
          name:head,text:request?(cut<0?'':detail.slice(0,cut)):detail})||new Notification(head,{body:detail,icon:'stream/icon.svg'});
          n.onclick=()=>{
            n.close();window.focus();
            if(current!==surface)return;
            if(action==='Заявки'&&current?.requests){current.requests();return;}
            if(['Обновления','Зрители','История'].includes(action))fn();
            else navigate(action==='Заявки'?'people':'rooms');
          };
        if(!desktopCards)setTimeout(()=>n.close(),22000);
      }catch{}
    }
  }
  function confirmAction(title,body,fn){
    put('confirmTitle',title);put('confirmText',body);
    $('confirmYes').onclick=()=>{$('confirmSocial').close();fn();};
    $('confirmSocial').showModal();
  }
  let writes=Promise.resolve(),saving=0,signingOut=false;
  function save(){
    if(signingOut)return Promise.resolve();
    account?.stamp();
    const json=JSON.stringify(book);
    saving++;
    const result=writes.then(()=>saveProfile(me,json));
    result.then(()=>{account?.changed();surface?.profileSaved?.();},()=>{});
    writes=result.catch(()=>{
      flash('Не удалось сохранить изменения','Проверьте доступ к хранилищу браузера.');
    }).finally(()=>{saving--;});
    return result;
  }
  const admissions=new Map(),excluded=new Set(),anonymous=new Set();
  // A return reservation belongs to one authenticated friend in this live
  // session. It never contains the previous admission token or media keys.
  const returns=new Map(),restartWindow=75000;
  let restoring=null,prepared=null,interrupted=false,consumedUntil=0;
  const tempLog=[];
  let prefs={privateOnly:true,relayOnly:false},lastWarning=0,changingKey=false;
  const preferenceKey='frameroom-privacy-1';
  try{
    const p=JSON.parse(localStorage.getItem(preferenceKey)||'{}');
    for(const k of Object.keys(prefs))if(typeof p[k]==='boolean')prefs[k]=p[k];
  }catch{prefs.relayOnly=true;}
  const canEdit=()=>!signingOut&&!voice?.busy()&&!loading&&!watching&&!grant&&!restoring&&!prepared&&!changingKey&&phase==='idle'&&!opts.busy();
  const nameOf=id=>book?.contacts[id]?.name||voice?.profile(id)?.name||'Профиль';
  const who=id=>nameOf(id)+' · '+short(id);
  function history(){return book?(book.events??=[]):tempLog;}
  function record(action,detail=''){
    const log=history();
    log.unshift({action,detail,time:Date.now()});
    if(log.length>100)log.length=100;
    if(book)save();
    safety.refresh();
  }
  function warning(action){
    if(Date.now()-lastWarning<6000)return;
    lastWarning=Date.now();
    record(action,'Доступ не предоставлен');
    flash(action,'Доступ не предоставлен','История',()=>safety.show('history'),true);
  }
  function snapshot(){
    const viewers=[];
    for(const [id] of admissions)viewers.push({id,name:nameOf(id),detail:(viewingFriends.has(id)?'В эфире':'Подключение')+' · '+short(id)+' · Подтверждён'});
    for(const [id] of returns)viewers.push({id,name:nameOf(id),detail:'Возвращается после обновления · '+short(id)});
    for(const n of anonymous)viewers.push({name:'Зритель '+n,detail:'По ссылке · Профиль не подтверждён'});
    return {viewers,requests:0,history:history(),count,relay:prefs.relayOnly,privateOnly:prefs.privateOnly,
      canEdit:canEdit(),profile:!!me,pin:!!me?.pinSalt,live:busy(),room:!!room,
      peoplePage:screen==='people',showStop:busy()||phase==='ready'};
  }
  function toggle(field,on){
    if(!canEdit()||!Object.hasOwn(prefs,field)){safety.refresh();return;}
    const next={...prefs,[field]:on};
    try{localStorage.setItem(preferenceKey,JSON.stringify(next));}
    catch{safety.refresh();put('safeHint','Не удалось сохранить режим. Проверьте хранилище браузера.');return;}
    prefs=next;
    if(field==='relayOnly'){
      if(window.frameRoomHybrid)mesh?.close();
      devices?.restart();account?.restart();watchLogin();
      if(me)connectFriends();
      record(on?'Только через TURN':'Прямое соединение разрешено');
    }
    if(field==='privateOnly')destinations();
    opts.render();draw();
  }
  async function lock(){
    if(!canEdit()||!me?.pinSalt)return;
    if(window.FrameWeb)await window.FrameWeb.setPreviews([]);
    changingKey=true;
    stopProbe();
    devices?.close();devices=null;account?.close();account=null;
    window.FrameAndroid?.privateNotice?.('clear');
    await surface?.destroy();surface=null;
    voice?.destroy();voice=null;
    net?.close();net=null;
    await writes;
    location.reload();
  }
  function editPin(mode){
    if(!canEdit()||!me)return;
    window.FrameSafety.editKey(me,async key=>{
      const sample=await seal(me,'{}');
      await unseal({...sample,storageKey:key});
    },async next=>{
      changingKey=true;
      const pending=writes.then(async()=>{
        if(window.FrameWeb&&next.pinSalt){
          await surface?.hidePreviews?.();
          await window.FrameWeb.setPreviews([]);
        }
        await saveProfile(next,JSON.stringify(book));
        me=next;surface?.pushChanged?.();
      });
      writes=pending.catch(()=>{});
      try{await pending;}
      finally{changingKey=false;safety.refresh();}
    },mode);
  }
  const safety=window.FrameSafety.createUI({
    snapshot,kick,stop:opts.stop,confirmStop:opts.confirmStop,toggle,lock,editPin,
    overlay:page=>surface?.openAccess?.(page),
    clear:()=>{history().length=0;if(me)save();safety.refresh();}
  });
  function transportSettings(){
    return {discovery,mode:FrameFriendPaths.mode(prefs.relayOnly),locked:prefs.relayOnly,busy:!canEdit(),quality:net&&{...net.quality},rows:routes?.report()||[]};
  }
  function transportMode(value){
    if(!integrated||!canEdit()||!FrameFriendPaths.choose(value,prefs.relayOnly))return false;
    connectFriends();return true;
  }
  function connectFriends(){
    net?.close();net=null;available.clear();posters.clear();enabled=false;discovery='';
    if(!me)return;
    const profile=book;
    routes=integrated?FrameFriendPaths.create({
      peers:()=>net?.links,platform:window.frameRoomAndroid?'android':'windows',fullMedia:!!window.frameRoomFullMedia,privacy:prefs.relayOnly,identity:me,book:()=>profile,presence:publicPresence,
      signal:(id,m)=>net?.send(id,m),paused:()=>myPresence()==='invisible',
      profile:publicCard,card:receiveCard,portraits:standalone||prefs.relayOnly?null:portraitTransport,
      canCall:ongoing=>!busy()&&!watching&&!grant&&!changingKey&&
        !(ongoing?voice?.legacyBusy():voice?.busy())&&surface?.canUseMic?.()!==false,
      async save(id,value,handset){
        const r=profile.contacts[id];
        if(profile!==book||r?.state!=='friend')throw Error('Revoked');
        const old=r.meshResume,was=r.handset;
        if(net?.links.get(id)?.secondary)value.secondary=true;
        r.meshResume=value;r.handset=handset;
        try{await save();}catch(err){if(r.meshResume===value){r.meshResume=old;r.handset=was;}throw err;}
      },
      packet:(id,m)=>{
        if(!anyone(id))return;
        if(m.op==='chat'&&direct(id)){
          const f=m.body,b=f?.body;
          if(!valid(f?.tag)||!['begin','ack','reject'].includes(f.op))return;
          if(f.op==='begin'&&(b?.a!==''||b.file||!['message','receipt'].includes(b.kind)||
            b.author!==id||b.targets?.length!==1||b.targets[0]!==me.id))return;
        }
        if(m.op==='chat'&&m.body?.op==='channelFile')return;
        if(m.op==='chat'&&routes?.online(id)){
          const path=routes.current(id);
          const reply=body=>!!me&&anyone(id)&&routes?.current(id)===path&&routes.online(id)&&path.send({op:'chat',body});
          reply.path=path;
          return receive(id,m,reply);
        }
        receive(id,m);
      },
      change(id){if(profile!==book)return;portraitChanged(id);voice?.meshChanged(id);draw();},
      error:flash
    }):null;
    net=new Network(me,book,{
      standalone,paths:routes,secondary:accountPhone&&!!book.accountDevice,
      busy:()=>voice?.busy()||busy()||!!watching||!!grant,relay:prefs.relayOnly||routes?.mode==='turn',
      selected(id,secondary){
        const r=profile.contacts[id];
        if(profile!==book||r?.state!=='friend')return;
        // An automatic media grant is scoped to the selected installation.
        // Renegotiate it over the authenticated link after a handoff.
        const moved=r.meshResume&&!!r.meshResume.secondary!==secondary;
        if(moved){routes?.forget(id);delete r.meshResume;delete r.handset;}
        if(moved||secondary&&!r.multiple){if(secondary)r.multiple=true;save();}
      },
      // Discovery can reconnect without interrupting established friend
      // links. Their own gone event revokes access if the link closes.
      status:(on,stage)=>{enabled=on;discovery=stage;window.FrameAndroid?.connectionStatus?.(stage);draw();},
      alert:()=>warning('Профиль не прошёл проверку'),
      failed:()=>warning('Связь через TURN не установлена. Прямое соединение отключено.'),
      voice:(id,m,slot)=>voice?.receive(id,m,slot),pending:id=>voice?.pending(id),
      groups:standalone?null:{
        allowed:id=>profile===book&&!!me&&!signingOut&&!changingKey&&!direct(id)&&
          myPresence()!=='invisible'&&routes?.mode!=='udp'&&
          (!(prefs.relayOnly||routes?.mode==='turn')||!!net?.cb.relay)&&surface?.groupPeer?.(id)===true,
        receive:(id,body,reply)=>surface?.groupReceive?.(id,body,reply),
        ready:id=>surface?.groupReady?.(id)
      },
      lost:(id,slot,dc)=>{voice?.lost(id,slot,dc);surface?.chatLost?.(dc);},extraReady:id=>voice?.linkReady(id),
      recovering:(id,slot)=>voice?.recovering(id,slot),mediaActive:id=>voice?.mediaActive(id),
      receive,profile:friendGreeting,card:receiveCard,
      portraits:standalone||prefs.relayOnly||['turn','udp'].includes(routes?.mode)?null:portraitTransport,
      presence:sendPresence,shareRoute:id=>surface?.pushHello?.(id),ready:id=>{greet(id);voice?.linkReady(id);if(anyone(id))surface?.chatReady?.(id);draw();},
      gone:id=>{
        if(!routes?.online(id)||voice?.legacyBusy())voice?.gone(id,true);revoke(id,'lost');forget(id);draw();
      }
    });
    routes?.start();
    // A notification click can arrive while the encrypted profile is being
    // mounted, before this network instance exists.
    surface?.webDiscovery?.();
  }
  // Tiny stills stay on the existing authenticated call link. A preview
  // never joins the stream, starts audio or acquires a capture device.
  const posters=new Map();
  let posterJob=null;
  function screenPoster(id,session){
    const item=posters.get(id),ad=available.get(id);
    return item&&item.session===session&&ad?.voiceSid===item.sid&&ad.session===session&&!ad.paused&&
      voice?.member(item.sid,id)?item.src:'';
  }
  function acceptPoster(id,sid,m){
    const ad=available.get(id);
    if(!ad||ad.voiceSid!==sid||ad.paused||ad.session!==m.session)return;
    const last=posters.get(id),now=performance.now();
    if(last?.session===m.session&&now-last.at<1200)return;
    const b=m.data;
    if(typeof b!=='string'||b.length>15000||b.length<128||!/^[a-zA-Z0-9+/]+={0,2}$/.test(b))return;
    // Accept only small baseline JPEG frames from the canvas encoder.
    let raw;
    try{raw=atob(b);}catch{return;}
    const n=i=>raw.charCodeAt(i),word=i=>256*n(i)+n(i+1);
    if(word(0)!==0xffd8||word(raw.length-2)!==0xffd9)return;
    let frame=false,scan=false;
    for(let i=2;i+9<raw.length;){
      if(n(i)!==255)return;
      const tag=n(i+1),size=word(i+2);
      if(size<2||i+2+size>raw.length)return;
      if(tag===0xda){scan=true;break;}
      if(tag===0xc0){
        const height=word(i+5),width=word(i+7);
        if(frame||n(i+4)!==8||!width||!height||width>320||height>180)return;
        frame=true;
      }else if(tag===0xe2){
        if(size<16||size>2048||raw.slice(i+4,i+16)!=='ICC_PROFILE\0')return;
      }else if(![0xe0,0xdb,0xc4,0xdd].includes(tag))return;
      i+=2+size;
    }
    if(!frame||!scan)return;
    posters.set(id,{sid,session:m.session,src:'data:image/jpeg;base64,'+b,at:now});
    surface?.screenPosterChanged?.(id,m.session);
  }
  function syncPosters(){
    if(posterJob&&(posterJob.owner!==room||phase!=='live'||isPaused||interrupted||!screenAudience.size)){
      clearTimeout(posterJob.timer);posterJob=null;
    }
    if(posterJob||!room?.voiceSid||phase!=='live'||isPaused||interrupted||!screenAudience.size)return;
    const owner=room,{session,voiceSid:sid}=owner,job=posterJob={owner};
    const current=()=>posterJob===job&&room===owner&&!interrupted&&phase==='live'&&!isPaused;
    const eligible=id=>current()&&screenAudience.has(id)&&canEnter(id,session)&&!admissions.has(id);
    async function refresh(){
      if(!current())return;
      let still,delay=5000;
      try{
        const peers=Array.from(screenAudience).filter(eligible);
        if(!peers.length)return;
        const video=surface?.screenPosterSource?.(),track=video?.srcObject?.getVideoTracks?.()[0];
        if(!track){delay=1250;return;}
        const stable=()=>current()&&surface?.screenPosterSource?.()===video&&video.srcObject?.getVideoTracks()[0]===track;
        if(video.paused||video.readyState<2){
          if(!window.ImageCapture)return;
          still=await new ImageCapture(track).grabFrame();
        }
        if(!stable())return;
        const w=still?.width||video.videoWidth,h=still?.height||video.videoHeight;
        if(!(w>0&&h>0))return;
        const ratio=Math.min(320/w,180/h,1),canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.floor(w*ratio));canvas.height=Math.max(1,Math.floor(h*ratio));
        canvas.getContext('2d',{alpha:false}).drawImage(still||video,0,0,canvas.width,canvas.height);
        let src=canvas.toDataURL('image/jpeg',.56);
        if(src.length>15023)src=canvas.toDataURL('image/jpeg',.31);
        if(!src.startsWith('data:image/jpeg;base64,')||src.length>15023||!stable())return;
        const packet={op:'poster',session,data:src.slice(23)};
        for(const id of peers)if(eligible(id))sendMedia(id,sid,packet);
      }catch{} // No preview is preferable to interrupting the actual call.
      finally{still?.close();if(current())job.timer=setTimeout(refresh,delay);}
    }
    job.timer=setTimeout(refresh,420);
  }
  function sendMedia(id,sid,packet){
    return sid?voice?.screen(sid,id,packet)===true:anyone(id)&&send(id,packet);
  }
  function transport(id,session,token,sid,slot){
    const link=net?.link(id,slot);
    if(!link)throw new Error('Offline');
    const config=link.pc.getConfiguration();
    const forceRelay=prefs.relayOnly||routes?.mode==='turn';
    if(forceRelay&&config.iceTransportPolicy!=='relay')throw new Error('TURN required');
    return {
      configuration:{iceServers:config.iceServers,iceTransportPolicy:forceRelay?'relay':'all'},
      relay:forceRelay,
      send:data=>sendMedia(id,sid,{op:'signal',session,token,...data})
    };
  }
  function canEnter(id,session){
    return room&&room.session===session&&!excluded.has(id)&&online(id)&&
      (room.voiceSid?screenAudience.has(id)&&voice?.member(room.voiceSid,id):anyone(id)&&(room.open||invited.has(id)));
  }
  function clearReturn(id){
    clearTimeout(returns.get(id)?.timer);returns.delete(id);
  }
  function reserve(id,expires){
    clearReturn(id);
    const item={nonce:random(16),session:room.session,expires};
    returns.set(id,item);
    item.timer=setTimeout(()=>{
      if(returns.get(id)!==item)return;
      clearReturn(id);advertise(id);draw();
    },Math.max(0,expires-Date.now()));
  }
  function requestEntry(id,m){
    if(!valid(m.token)||!valid(m.session))return;
    const distributed=!!room?.publisher.distributed;
    if(m.protocol!==(distributed?3:2)){
      sendMedia(id,room?.voiceSid,{op:'result',session:m.session,token:m.token});
      flash('Другу нужно обновить FrameRoom','Обновите приложение у обоих участников и повторите вход.');return;
    }
    const slot=returns.get(id);
    const returning=!!slot&&slot.session===m.session&&slot.expires>Date.now()&&
      m.resume===1&&m.returnCode===slot.nonce;
    if(interrupted||!canEnter(id,m.session)||admissions.has(id)||
       (m.returnCode!==undefined&&!returning)){
      sendMedia(id,room?.voiceSid,{op:'denied',session:m.session,token:m.token});
      warning('Посторонний или повторный запрос входа');return;
    }
    clearReturn(id);
    const item={session:m.session,token:m.token,voiceSid:room.voiceSid,upload:distributed&&!room.voiceSid?m.upload:0,resume:!room.voiceSid&&m.resume===1};
    // The current room, authenticated peer, offer and any return ticket
    // have just been verified. There is no second, manual admission step.
    const token=item.token;
    const publisher=room.publisher;
    admissions.set(id,item);
    if(invited.has(id))invited.get(id).entered=true;
    record('Вход разрешён',who(id));
    try{
      if(!sendMedia(id,item.voiceSid,{op:'admit',session:item.session,token,fast:room.fast,paused:isPaused,distributed:!!publisher.distributed,directOnly:!!publisher.directOnly}))throw new Error('Offline');
      publisher.admit(id,transport(id,item.session,token,item.voiceSid),item.upload).catch(()=>{
        if(admissions.get(id)===item)revoke(id,'lost');
      });
    }catch{revoke(id,'lost');}
    draw();
  }
  function revoke(id,reason){
    const item=admissions.get(id);
    if(!item)return;
    admissions.delete(id);viewingFriends.delete(id);
    room?.publisher.drop(id,reason);
    if(reason!=='left'&&reason!=='update')sendMedia(id,item.voiceSid,{op:'closed',session:item.session,token:item.token,reason});
    if(reason==='capacity')flash('Не хватает отдачи для подключения','Нужен ещё один помощник или больший лимит у ведущего.');
    record(reason==='kick'?'Зритель исключён':reason==='capacity'?'Недостаточно отдачи':reason==='lost'?'Соединение прервано':reason==='update'?'Зритель обновляет приложение':'Зритель вышел',who(id));
    draw();
  }
  function kick(id){
    if(!room||(!admissions.has(id)&&!returns.has(id)))return;
    if(returns.has(id)){clearReturn(id);record('Зритель исключён',who(id));}
    excluded.add(id);invited.delete(id);
    revoke(id,'kick');advertise(id);draw();
  }
  function signal(id,m){
    const item=admissions.get(id);
    if(item&&item.token===m.token&&item.session===m.session&&canEnter(id,m.session)){
      room.publisher.connections.get(id)?.publisher.signal(m);
    }else if(watching?.id===id&&watching.token===m.token&&watching.session===m.session){
      watching.receiver.signal(m);
    }
  }
  function viewerEvent(id,on,reason){
    if(!room||!admissions.has(id))return;
    if(!on){revoke(id,reason||'lost');return;}
    if(!viewingFriends.has(id)){
      viewingFriends.add(id);record('Зритель подключился',who(id));draw();
    }
  }
  function linkEvent(number,on){
    if(on){
      anonymous.add(number);record('Вход по ссылке','Зритель '+number+' · Без проверки профиля');
      flash('Подключился зритель по ссылке','Личность не подтверждена','Зрители',()=>safety.show('audience'),true);
    }else if(anonymous.delete(number))record('Зритель вышел','По ссылке · '+number);
    safety.refresh();
  }
  // A publisher and a single viewer may coexist only inside the same call.
  // A picker, personal show or a different call cannot inherit that access.
  const sameCallViewer=sid=>!!sid&&sid===watching?.voiceSid&&voice?.member(sid,watching.id);
  const canWatch=offer=>phase==='idle'&&!callTarget||!!offer?.voiceSid&&
    offer.voiceSid===room?.voiceSid&&['live','paused'].includes(phase);
  function allowStart(){
    if(restoring?.saved.role==='viewer')cancelRestore();
    if(loading||changingKey||watching&&!sameCallViewer(callTarget?.voiceSid)||grant||restoring||$('pinBox').open)return false;
    if(prepared&&!sameDestination(prepared,target()))return false;
    if(callTarget)return callTarget.voiceSid===voice?.scope()?.sid;
    if(target())return true;
    if(!prefs.privateOnly&&$('target').value==='link')return true;
    if(!me)$('meBtn').click();else if($('target').value==='personal')flash('Выберите друзей для показа');else roomEditor();
    return false;
  }
  function contacts(){save();draw();surface?.pushChanged?.();}
  // Keep large strings out of state snapshots, chat rosters and voice offers.
  let avatarVersion=0;
  // Cache only validated derivatives of authenticated friends in memory.
  // The WeakMap loses access when a contact is removed or replaced.
  const friendArt=new WeakMap(),artJobs=new WeakMap();
  function profileArt(id){
    if(!id||!me)return;
    if(id===me.id)return book.profileArt;
    const r=book.contacts[id],item=r?.state==='friend'&&friendArt.get(r);
    if(item&&item.photo===(r.avatar||null)&&(!item.value.motion||!withdrawn.has(r)))return item.value;
  }
  function setArt(value){
    if(value===null){delete book.profileArt;return;}
    book.profileArt=value;
  }
  function clearMotion(){
    rendition=null;
    if(book.profileArt?.motion)Object.assign(book.profileArt,{motion:'',ms:0});
  }
  async function receiveArt(id,r,m){
    if(m.art===undefined)return;
    const value=m.art,photo=m.avatar;
    if(value===null){
      artJobs.delete(r);
      withdrawPortrait(id,r);
      if(friendArt.delete(r)){avatarVersion++;draw();}
      return;
    }
    if(!validArt(value)||(photo!==null&&!validAvatar(photo))||value.motion&&!photo)return;
    if(!value.motion&&!withdrawn.has(r)){
      withdrawPortrait(id,r);
      if(friendArt.get(r)?.value.motion){avatarVersion++;draw();}
    }
    const cached=friendArt.get(r);
    if(cached&&cached.photo===photo&&['motion','ms','banner','effect'].every(k=>cached.value[k]===value[k])){
      if(value.motion&&withdrawn.delete(r)){avatarVersion++;draw();}
      artJobs.delete(r);return;
    }
    const request={value,photo},existing=artJobs.get(r);
    if(existing){existing.next=request;return;}
    const job={next:request};artJobs.set(r,job);
    while(artJobs.get(r)===job){
      const next=job.next;
      let ok=true;
      for(const [src,moving] of [[next.value.motion,true],[next.value.banner,false]]){
        if(!src)continue;
        const img=new Image();img.src='data:image/webp;base64,'+src;
        try{
          await img.decode();
          ok=moving?!!motionFrames(src,img):img.naturalWidth===384&&img.naturalHeight===128;
        }catch{ok=false;}
        if(!ok||artJobs.get(r)!==job||next!==job.next)break;
      }
      if(book?.contacts[id]!==r||r.state!=='friend'||artJobs.get(r)!==job)return;
      if(next!==job.next)continue;
      artJobs.delete(r);
      if(ok){
        if(next.value.motion)withdrawn.delete(r);
        friendArt.set(r,next);avatarVersion++;draw();
      }
      return;
    }
  }
  // Send only the same rendered derivatives as the authenticated greeting.
  // Neither an invitation ticket nor the status belongs to a Mesh card.
  // A local rendition may replace bytes in an ordinary authenticated
  // greeting. It never edits a profile, wakes a peer or starts a sync.
  let rendition=null;
  function samePortrait(p){
    return !!(me&&!signingOut&&p&&p.owner===me.id&&p.face===book.face&&p.photo===book.avatar&&
      p.motion===(book.profileArt?.motion||'')&&p.ms===(book.profileArt?.ms||0));
  }
  function usePortrait(p,still,clip){
    if(!samePortrait(p)||!p.photo||!validAvatar(still)||still.length>p.photo.length||
      typeof clip!=='string'||clip.length>p.motion.length||!!clip!==!!p.motion)return false;
    if(clip&&(!validArt({...book.profileArt,motion:clip})||motionFrames(clip)<motionFrames(p.motion)))return false;
    rendition={source:{...p},still,clip};return true;
  }
  // For a single installation there is no account sync clock. Reuse the
  // existing public version field on both friend paths so a late Mesh
  // snapshot cannot undo an edit (including an explicit withdrawal) that
  // already arrived over WebRTC. This clock is never stored or synced.
  let localCardVersion=Date.now();
  function profileEdited(){
    if(!book.accountDevice)localCardVersion=Math.max(Date.now(),localCardVersion+1);
    contacts();
    for(const [id] of friends())greet(id);
  }
  function publicCard(id){
    if(!me||signingOut||!anyone(id))return;
    if(rendition&&!samePortrait(rendition.source))rendition=null;
    const art=rendition?.clip?{...book.profileArt,motion:rendition.clip}:book.profileArt;
    return {name:book.name,face:book.face,avatar:rendition?.still||book.avatar||null,art:art||null,
      cardVersion:book.accountDevice?book.accountVersions?.profile||0:localCardVersion};
  }
  function friendGreeting(id){
    const card=publicCard(id);
    if(card)return {...card,op:'friend',ticket:book.contacts[id].ticket,presence:publicPresence()};
  }
  const seenCards=new WeakMap();
  function receiveCard(id,m){
    const r=book?.contacts[id],name=clean(m?.name,24);
    if(signingOut||r?.state!=='friend'||!name)return;
    // A paired phone can reconnect with an older copy than the PC.
    const version=m.cardVersion;
    if(version!==undefined){
      if(!Number.isSafeInteger(version)||version<0||version>(Date.now()+300000)*2+1||
         version<(seenCards.get(r)||0))return;
      if(version)seenCards.set(r,version);
    }
    const face=Number.isInteger(m.face)&&m.face>=0&&m.face<16?m.face:r.face;
    if(r.name!==name||r.face!==face){r.name=name;r.face=face;contacts();}
    receiveAvatar(id,r,m.avatar);
    receiveArt(id,r,m);
  }
  // Optional high-resolution animation never enters the contact book. A
  // session represents one exact, already authenticated friend channel.
  const portraitSessions=new Map(),portraitListeners=new Set(),withdrawn=new WeakSet();
  const portraitFriend=id=>!!(me&&!signingOut&&valid(id)&&id!==me.id&&book?.contacts[id]?.state==='friend');
  const canSharePortrait=id=>portraitFriend(id)&&net&&!net.destroyed&&net.book===book&&!standalone&&!direct(id)&&
    !prefs.relayOnly&&routes?.mode!=='turn'&&myPresence()!=='invisible';
  function meshPortrait(id){
    if(canSharePortrait(id)&&['udp','auto'].includes(routes?.mode))return routes.portrait?.(id);
  }
  function portraitPath(id){
    if(!canSharePortrait(id))return;
    const link=net.links.get(id);
    if(routes?.mode!=='udp'&&link?.hdVisible&&link.hd&&link.peer===id&&link.dc.readyState==='open')try{
      const ice=link.pc.sctp.transport.iceTransport;
      const pair=ice.getSelectedCandidatePair();
      if(link.pc.connectionState==='connected'&&[pair.local,pair.remote].every(c=>['host','srflx','prflx'].includes(c.type)))return link;
    }catch{} // An unknown or changing route is not evidence of a direct path.
    return meshPortrait(id);
  }
  function portraitEvent(id,type,data,token){
    for(const fn of portraitListeners){
      try{fn(id,type,data,token)?.catch?.(()=>{});}catch{}
    }
  }
  function portraitChanged(id){
    const prior=portraitSessions.get(id),link=portraitPath(id);
    if(prior?.link===link)return;
    if(prior){
      portraitSessions.delete(id);
      portraitEvent(id,'close',undefined,prior.token);
    }
    if(link&&portraitPath(id)===link&&!portraitSessions.has(id)){
      const token=link.mesh===true?link:Object.freeze({});
      portraitSessions.set(id,{link,token});
      portraitEvent(id,'open',undefined,token);
    }
  }
  function portraitPacket(data){
    if(!data||typeof data!=='object'||Array.isArray(data))return false;
    const keys=Object.keys(data);
    if(!keys.length||keys.length>16)return false;
    for(const key of keys){
      const v=data[key];
      if(!/^[a-zA-Z][a-zA-Z0-9_]{0,31}$/.test(key)||key==='constructor'||key==='prototype'||
         !(v===null||typeof v==='boolean'||Number.isFinite(v)||typeof v==='string'&&v.length<=16384))return false;
    }
    return encoder.encode(JSON.stringify(data)).length<=16384;
  }
  const portraitTransport={
    change:portraitChanged,
    receive(id,link,data){
      // The far end may lack ICE pair information even if we have it.
      // Reply on the very same authenticated native path that asked.
      if(link?.mesh===true){
        if(link===meshPortrait(id)&&portraitPacket(data)&&encoder.encode(JSON.stringify(data)).length<=3850)
          portraitEvent(id,'message',data,link);
        return;
      }
      const active=portraitSessions.get(id);
      if(active?.link===link&&portraitPath(id)===link&&portraitPacket(data))
        portraitEvent(id,'message',data,active.token);
    }
  };
  function withdrawPortrait(id,r){
    if(withdrawn.has(r))return;
    withdrawn.add(r);portraitEvent(id,'withdraw');
  }
  const directPortrait=Object.freeze({
    friend:portraitFriend,
    withdrawn:id=>portraitFriend(id)&&withdrawn.has(book.contacts[id]),
    current(original=false){
      if(!me||signingOut)return;
      const local=!original&&samePortrait(rendition?.source)?rendition:null;
      return {photo:local?.still||book.avatar||null,motion:local?.clip||book.profileArt?.motion||'',ms:book.profileArt?.ms||0};
    },
    subscribe(fn){
      if(typeof fn!=='function')throw TypeError('Portrait listener required');
      portraitListeners.add(fn);
      return ()=>portraitListeners.delete(fn);
    },
    peers:()=>[...portraitSessions.keys()].filter(id=>portraitSessions.get(id).link===portraitPath(id)),
    session(id){
      const entry=portraitSessions.get(id);
      if(entry&&entry.link===portraitPath(id))return entry.token;
    },
    valid(id,token){
      return !!token&&token===(token.mesh===true?meshPortrait(id):directPortrait.session(id));
    },
    send(id,data,token){
      if(token?.mesh===true)return token===meshPortrait(id)&&portraitPacket(data)&&routes.sendPortrait(id,data,token);
      const active=portraitSessions.get(id);
      if(!active||token!==active.token||active.link!==portraitPath(id)||
         active.link.dc.bufferedAmount>32768||!portraitPacket(data))return false;
      return active.link.send({op:'portraitHD',data});
    }
  });
  const avatars={
    direct:directPortrait,validArt,motionFrames,art:profileArt,usePortrait,
    saveArt:value=>{
      if(!me||!validArt(value)||value.motion!==(book.profileArt?.motion||'')||value.ms!==(book.profileArt?.ms||0))return false;
      setArt(value);avatarVersion++;profileEdited();return true;
    },
    size:avatarSize,valid:validAvatar,
    get version(){return avatarVersion;},
    get:id=>id&&me?.id===id?book.avatar:id&&book?.contacts[id]?.state==='friend'?book.contacts[id].avatar:undefined
  };
  const pendingAvatars=new WeakMap();
  async function receiveAvatar(id,r,avatar){
    if(avatar===undefined)return; // Older clients only know the numeric face.
    if(avatar===null){
      pendingAvatars.delete(r);
      if(r.avatar){delete r.avatar;avatarVersion++;contacts();}
      return;
    }
    if(avatar===r.avatar){pendingAvatars.delete(r);return;}
    if(!validAvatar(avatar))return;
    const current=pendingAvatars.get(r);
    if(current){current.next=avatar;return;}
    // Decode at most one thumbnail per friend at a time. A reset, removal
    // or newer choice while decoding must win over the older frame.
    const job={next:avatar};
    pendingAvatars.set(r,job);
    while(pendingAvatars.get(r)===job){
      const next=job.next,img=new Image();
      img.src='data:image/webp;base64,'+next;
      let ok=false;
      try{await img.decode();ok=img.naturalWidth===avatarSize&&img.naturalHeight===avatarSize;}catch{}
      if(pendingAvatars.get(r)!==job||book?.contacts[id]!==r||r.state!=='friend')return;
      if(next!==job.next)continue;
      pendingAvatars.delete(r);
      if(ok){r.avatar=next;avatarVersion++;contacts();}
    }
  }
  function navigate(tab){
    if(!['cast','rooms','people','channel','live'].includes(tab))return;
    closeMenu();screen=tab==='rooms'?'cast':tab;draw();
    for(const pane of document.querySelectorAll('.scroll:not([hidden])'))pane.scrollTop=0;
  }
  function destinations(next){
    const old=next??$('target').value;
    const list=$('target');list.replaceChildren();
    if(me)for(const item of book.rooms)if(!item.voice)list.add(new Option(item.name,item.id));
    if(callTarget)list.add(new Option(callTarget.name,'voice'));
    if(selectedFriends.some(anyone))list.add(new Option('Личный показ','personal'));
    if(!prefs.privateOnly)list.add(new Option('По ссылке','link'));
    if(!list.options.length)list.add(new Option(me?'Нужна комната':'Только комнаты','profile'));

    list.value=old!=='create'&&[...list.options].some(x=>x.value===old)?old:list.options[0].value;

  }
  function advertise(id){
    if(room?.voiceSid?!voice?.member(room.voiceSid,id):!anyone(id))return;
    const allowed=room&&canEnter(id,room.session);
    const slot=returns.get(id);
    const a=allowed?{protocol:room.publisher.distributed?3:2,directOnly:!!room.publisher.directOnly,
      roomKey:room.chatAddress||undefined,
      returnCode:slot&&slot.expires>Date.now()?slot.nonce:undefined,
      voiceSid:room.voiceSid,kind:opts.kind(),name:room.name,theme:room.theme,open:room.open,session:room.session,count,paused:isPaused,invite:invited.get(id)?.nonce||''}:null;
    sendMedia(id,room?.voiceSid,{op:'room',room:a});
  }
  function broadcast(){
    if(room?.voiceSid){for(const id of screenAudience)advertise(id);}
    else for(const [id] of friends())advertise(id);
  }
  function greet(id){
    const r=book.contacts[id];if(!r)return;
    if(r.state==='sent'){
      r.requestAt=Date.now();send(id,{op:'request',name:book.name,face:book.face,ticket:r.ticket});
    }else if(r.state==='friend'){
      const greeting=friendGreeting(id);
      if(!greeting)return;
      if(!send(id,greeting)){routes?.sendProfile?.(id);sendPresence(id);}
      routes?.hello(id);
      surface?.pushHello?.(id);
      advertise(id);voice?.advertise(id);
    }else if(r.state==='declined')send(id,{op:'reject',ticket:r.ticket});
  }
  function invitation(id){
    if(!room||room.voiceSid||!anyone(id)||excluded.has(id))return;
    const existing=invited.get(id);
    if(existing&&!existing.entered&&Date.now()-existing.time<4500)return;
    invited.set(id,{nonce:random(16),time:Date.now()});advertise(id);draw();
    if(online(id))flash('Приглашение отправлено',book.contacts[id].name+' · '+room.name);
    else flash('Приглашение ждёт подключения','Друг получит его, если откроет приложение до конца эфира.');
  }
  function withdraw(id){
    if(invited.get(id)?.entered)return;
    clearReturn(id);
    invited.delete(id);advertise(id);draw();
  }
  function declineShare(id){
      const a=available.get(id);if(!a?.invite)return;
      if(restoring?.saved.host===id)cancelRestore();
      declined.add(a.invite);send(id,{op:'decline',token:a.invite});show('flash',false);
      if(a.open)a.invite='';else available.delete(id);draw();
    }
  function closeViewer(){
    const previous=watching;
    grant=null;watching=null;
    if(previous)sendMedia(previous.id,previous.voiceSid,{op:'leave',session:previous.session,token:previous.token});
    window.hideRoomPlayer?.();draw();
  }
  // The updater transfers this once between local processes. All admission
  // tokens, invitation nonces, keys and transports are created afresh.
  function updateSnapshot(){
    if(!me||voice?.busy()||loading||changingKey||$('pinBox').open)return null;
    const base={owner:me.id,relay:prefs.relayOnly,expires:Date.now()+restartWindow};
    if(watching&&anyone(watching.id)){
      const {id,session,receiver}=watching;
      return {...base,role:'viewer',host:id,session,distributed:!!receiver.distributed,
        directOnly:!!receiver.directOnly,upload:receiver.upload||0,playback:window.roomPlayback?.()};
    }
    if(!room||!['live','paused'].includes(phase))return null;
    return {...base,role:'host',session:room.session,target:room.id,open:!!room.open,
      distributed:!!room.publisher.distributed,directOnly:!!room.publisher.directOnly,
      invited:[...invited.keys()].filter(id=>anyone(id)&&!excluded.has(id)),excluded:[...excluded],
      admitted:[...viewingFriends].filter(id=>admissions.get(id)?.resume&&canEnter(id,room.session))};
  }
  async function interruptUpdate(){
    if(interrupted)return;
    interrupted=true;
    const local=watching;
    try{
      const notify=(id,item)=>send(id,{op:'restarting',session:item.session,token:item.token});
      if(local)notify(local.id,local);
      else if(room)for(const [id,item] of admissions){
        if(item.resume&&viewingFriends.has(id)&&canEnter(id,item.session))notify(id,item);
      }
      // Give the existing authenticated data channel one turn to flush.
      await new Promise(resolve=>setTimeout(resolve,150));
      if(local&&watching===local)closeViewer();
    }finally{interrupted=false;}
  }
  function peerRestart(id,m){
    if(interrupted||!valid(m.session)||!valid(m.token))return;
    const item=admissions.get(id);
    if(item?.resume&&item.token===m.token&&item.session===m.session&&
        viewingFriends.has(id)&&canEnter(id,m.session)){
      reserve(id,Date.now()+restartWindow);
      revoke(id,'update');advertise(id);
    }else if(watching?.id===id&&watching.token===m.token&&watching.session===m.session){
      const saved=updateSnapshot();
      available.delete(id);closeViewer();
      if(saved)beginRestore(saved,true);
    }
  }
  function currentUpdate(s){
    return !!me&&me.id===s.owner&&s.relay===prefs.relayOnly&&
      s.expires>Date.now()&&!changingKey&&!loading&&!$('pinBox').open;
  }
  function sameMode(s,mode){
    return s.distributed===!!mode.distributed&&s.directOnly===!!mode.directOnly;
  }
  function sameDestination(s,choice){
    return currentUpdate(s)&&!!choice&&choice.id===s.target&&!!choice.open===s.open&&
      s.invited.every(anyone)&&s.admitted.every(anyone);
  }
  function finishRestore(ok){
    if(!restoring)return;
    const request=restoring;restoring=null;clearTimeout(request.timer);
    if($('flashAction').onclick===request.cancel)show('flash',false);
    request.resolve(ok);draw();
  }
  function cancelRestore(){
    finishRestore(false);
    if(grant?.saved)cancelGrant(grant.token);
    if(prepared){
      prepared=null;selectedFriends=[];destinations();draw();
    }
  }
  function tryReturn(){
    const s=restoring?.saved;
    if(!restoring?.ready||s.role!=='viewer')return;
    if(!currentUpdate(s)||!anyone(s.host)||phase!=='idle'||watching||grant||opts.busy()){
      finishRestore(false);return;
    }
    const offer=available.get(s.host);
    if(!offer||!online(s.host))return;
    if(!offer.secure||offer.session!==s.session||!sameMode(s,offer)){
      finishRestore(false);return;
    }
    // A restarting host issues a new per-viewer reservation. A legacy
    // host that stayed online receives the usual, unprivileged request.
    if(restoring.remote&&!offer.returnCode)return;
    const upload=offer.distributed&&!offer.directOnly?Math.min(s.upload,FrameRelaySettings.help()):0;
    finishRestore(join(s.host,s.session,upload,s)===true);
  }
  function prepareHost(s){
    if(![s.invited,s.excluded,s.admitted].every(ids=>Array.isArray(ids)&&ids.every(valid))||
        s.invited.some(id=>s.excluded.includes(id))||
        s.admitted.some(id=>s.excluded.includes(id)||(!s.open&&!s.invited.includes(id))))return false;
    const choice=s.target==='personal'&&s.invited.length?{id:'personal',open:false}:
      book.rooms.find(r=>!r.voice&&r.id===s.target);
    if(!sameDestination(s,choice))return false;
    selectedFriends=s.target==='personal'?[...s.invited]:[];
    destinations(s.target);
    if(!sameDestination(s,target()))return false;
    prepared=s;opts.render();return true;
  }
  function beginRestore(saved,remote){
    if(!saved||!valid(saved.owner)||!valid(saved.session)||!['host','viewer'].includes(saved.role)||
        !Number.isSafeInteger(saved.expires)||saved.expires<=Date.now()||saved.expires>Date.now()+restartWindow||
        typeof saved.distributed!=='boolean'||typeof saved.directOnly!=='boolean'||
        (saved.directOnly&&!saved.distributed)||restoring||prepared||grant||room||watching||phase!=='idle')
      return Promise.resolve(false);
    return new Promise(resolve=>{
      const request=restoring={saved,remote,resolve};
      request.timer=setTimeout(()=>{if(restoring===request)finishRestore(false);},saved.expires-Date.now());
      // Always use the normal profile opening flow, including any PIN prompt.
      initialProfile.then(()=>{
        if(restoring!==request)return;
        if(!currentUpdate(saved)||phase!=='idle'||opts.busy()||watching||grant){finishRestore(false);return;}
        if(saved.role==='host'){finishRestore(prepareHost(saved));return;}
        if(!valid(saved.host)||!anyone(saved.host)||!Number.isFinite(saved.upload)||saved.upload<0){
          finishRestore(false);return;
        }
        request.ready=true;
        flash('Возвращаемся в эфир','Ждём подключения к ведущему.','Отменить',cancelRestore);
        clearTimeout(timer);
        request.cancel=$('flashAction').onclick;
        tryReturn();
      }).catch(()=>{if(restoring===request)finishRestore(false);});
    });
  }
  function restoreUpdate(saved){
    // A failed installation can return here without a page reload.
    // A later attempt must take a new snapshot rather than reuse this one.
    if(!Number.isSafeInteger(saved?.expires)||saved.expires<=consumedUntil)return Promise.resolve(false);
    consumedUntil=saved.expires;
    return beginRestore(saved,false);
  }
  function join(id,confirmedSession=null,upload=0,saved=null){
    if(!saved&&restoring)cancelRestore();
    const offer=available.get(id);
    if(!offer||!online(id)||(offer.voiceSid?!voice?.member(offer.voiceSid,id):!anyone(id))){flash('Эфир больше не доступен');return;}
    if(!canWatch(offer)){flash('Завершите свой показ или предпросмотр','Так изображение плеера не попадёт в ваш эфир.');return;}
    if(watching||grant||prepared||opts.busy()||$('pinBox').open||changingKey||document.body.hasAttribute('data-updating'))return;
    if(!offer.secure){flash('Ведущему нужно обновить FrameRoom','Обновите приложение у обоих участников и повторите вход.');return;}
    if(offer.distributed){
      if(!FrameRelay.supported()){flash('Режим показа недоступен','Обновите Chrome или Edge.');return;}
      if(confirmedSession!==offer.session&&!offer.directOnly){
        FrameRelaySettings.confirmJoin({room:offer.name,host:nameOf(id),hideIp:prefs.relayOnly,directOnly:offer.directOnly},
          amount=>{if(available.get(id)?.directOnly===offer.directOnly)join(id,offer.session,amount);});
        return;
      }
    }else upload=0;
    const token=random(16);
    grant={token,id,voiceSid:offer.voiceSid,session:offer.session,distributed:offer.distributed,directOnly:offer.directOnly,upload,saved};
    if(!sendMedia(id,offer.voiceSid,{op:'join',protocol:offer.distributed?3:2,session:offer.session,token,upload,
        resume:1,returnCode:saved?offer.returnCode:undefined})){
      grant=null;draw();return false;
    }
    draw();
    if(!offer.voiceSid)flash('Подключаемся к показу','Устанавливаем соединение с ведущим.','Отменить',()=>cancelGrant(token));
    setTimeout(()=>{
      if(grant?.token===token){cancelGrant(token);flash('Ведущий не ответил','Попробуйте ещё раз.');}
    },saved?Math.min(65000,Math.max(0,saved.expires-Date.now())):65000);
    return true;
  }
  function cancelGrant(token){
    if(!grant||grant.token!==token)return;
    sendMedia(grant.id,grant.voiceSid,{op:'leave',session:grant.session,token});
    grant=null;draw();
  }
  function joinResult(id,m){
    if(!grant||id!==grant.id||m.token!==grant.token||m.session!==grant.session)return;
    const ad=available.get(id),{distributed,directOnly,upload,saved,voiceSid}=grant;
    grant=null;show('flash',false);
    if(m.op!=='admit'||!ad?.secure||voiceSid!==ad.voiceSid||(voiceSid&&!voice?.member(voiceSid,id))||ad.session!==m.session||ad.distributed!==distributed||
        (m.distributed===true)!==distributed||ad.directOnly!==directOnly||(m.directOnly===true)!==directOnly||(!voiceSid&&!anyone(id))||!canWatch(ad)||
        (saved&&!currentUpdate(saved))||opts.busy()||document.body.hasAttribute('data-updating')||$('pinBox').open){
      if(m.op==='admit')sendMedia(id,voiceSid,{op:'leave',token:m.token,session:m.session});
      draw();flash('Вход не разрешён','Запрос отклонён, истёк или комната уже закрыта.');return;
    }
    const token=m.token,session=ad.session;
    try{
      const transportInfo=transport(id,session,token,voiceSid);
      const mode=document.querySelector('input[name="videoMode"]:checked')?.value;
      const motion=$('priority60').checked||mode==='games'||FrameQuality.presets[mode]?.fps===60;
      const receiver=distributed?new FrameRelay.Viewer(id,transportInfo,upload,directOnly,motion):new FrameMedia.Viewer(id,transportInfo,{fast:!!m.fast});
      watching={id,session,token,receiver,voiceSid};
      window.openRoomPlayer({receiver,fast:!!m.fast,paused:!!m.paused,playback:saved?.playback,title:ad.name+'  ·  '+nameOf(id)},
        msg=>{
          if(watching?.token!==token)return;
          watching=null;sendMedia(id,voiceSid,{op:'leave',session,token});
          record('Просмотр завершён',who(id));draw();if(msg)flash(msg);
        },
        ()=>record('Вход в комнату',who(id)));
      draw();
    }catch{
      sendMedia(id,voiceSid,{op:'leave',session,token});closeViewer();flash('Не удалось подключить плеер');
    }
  }
  function closedByHost(id,m){
    if(grant?.id===id){joinResult(id,m);return;}
    if(watching?.id!==id||watching.token!==m.token||watching.session!==m.session)return;
    closeViewer();
    flash(m.reason==='kick'?'Ведущий отключил вас от эфира':m.reason==='capacity'?'Нет свободной отдачи. Нужен помощник или выше лимит у ведущего.':'Соединение закрыто');
  }
  function forget(id){
    posters.delete(id);available.delete(id);
    if(grant?.id===id)grant=null;
    if(watching?.id===id)closeViewer();
    draw();
  }
  function roomAd(id,a){
    const prev=available.get(id);
    const inCall=valid(a?.voiceSid)&&voice?.member(a.voiceSid,id)&&
      (a.protocol===2||a.protocol===3&&a.directOnly===true);
    if(!a||!valid(a.session)||!clean(a.name,32)||(a.voiceSid!==undefined?!inCall:!a.open&&!valid(a.invite))){
      if(prev?.invite)show('flash',false);forget(id);return;
    }
    if(prev&&prev.session!==a.session)forget(id);
    const invitedNow=!inCall&&valid(a.invite)&&!declined.has(a.invite);
    if(!inCall&&!a.open&&!invitedNow){forget(id);return;}
    const info={voiceSid:inCall?a.voiceSid:undefined,kind:['browser','monitor','phone'].includes(a.kind)?a.kind:'window',secure:a.protocol===2||a.protocol===3,distributed:a.protocol===3,name:clean(a.name,32),theme:['city','planet'].includes(a.theme)?a.theme:'sunset',open:!!a.open,session:a.session,invite:invitedNow?a.invite:'',
      directOnly:a.protocol===3&&a.directOnly===true,paused:!!a.paused,count:Math.max(0,Math.min(999,+a.count||0))};
    if(valid(a.returnCode))info.returnCode=a.returnCode;
    if(typeof a.roomKey==='string'&&/^[a-f0-9]{32}(:[a-f0-9]{32}){1,2}$/.test(a.roomKey))info.roomKey=a.roomKey;
    if(!info.voiceSid||info.paused||prev?.voiceSid!==info.voiceSid)posters.delete(id);
    available.set(id,info);
    if(watching?.id===id)watching.receiver.emit('remoteVideoMuteState',{muted:info.paused});
    const returning=restoring?.saved.host===id;
    if(!returning&&prev?.session!==info.session&&!info.paused&&(!invitedNow||!received.has(a.invite)))
      notifyScreen(id,info,invitedNow);
    if(invitedNow){
      send(id,{op:'delivered',token:a.invite});
      if(!received.has(a.invite)){
        received.add(a.invite);
        if(!returning&&!window.frameRoomAndroid&&(!desktopCards||document.hasFocus())&&!surface?.mutedChannelInvite?.(id,info.roomKey,false)&&(!document.hasFocus()||!surface?.showOffer?.(id)))
          flash(book.contacts[id].name+' приглашает вас','Комната «'+info.name+'»','Войти',()=>{
            if(available.get(id)?.session!==info.session)return;
            if(!watching&&!grant&&phase==='idle')surface?.showOffer?.(id,true);
            join(id);
          },!desktopCards);
      }
    }
    if(returning)tryReturn();
    draw();
  }
  // A temporary link only carries the voice protocol. Screen commands
  // arrive inside the matching call and pair, never the friend API.
  function receiveScreen(id,sid,m){
    if(!voice?.member(sid,id)||!m||typeof m!=='object')return;
    if(m.op==='poster'){acceptPoster(id,sid,m);return;}
    if(m.op==='room'){
      if(m.room===null){
        if(available.get(id)?.voiceSid===sid)forget(id);
      }else if(m.room?.voiceSid===sid&&m.room.open===false&&!m.room.invite)roomAd(id,m.room);
      return;
    }
    if(!valid(m.session)||!valid(m.token))return;
    const outgoing=room?.voiceSid===sid&&room.session===m.session;
    const incoming=watching?.voiceSid===sid&&watching.id===id&&watching.session===m.session;
    const pending=grant?.voiceSid===sid&&grant.id===id&&grant.session===m.session;
    switch(m.op){
      case 'join':if(outgoing)requestEntry(id,m);break;
      case 'admit':
      case 'denied':if(pending)joinResult(id,m);break;
      case 'closed':if(incoming||pending)closedByHost(id,m);break;
      case 'leave':if(outgoing&&admissions.get(id)?.token===m.token)revoke(id,'left');break;
      case 'signal':if(outgoing||incoming)signal(id,m);break;
    }
  }
  function receive(id,m,reply,slot){
    if(!m||typeof m.op!=='string')return;
    const r=book.contacts[id],name=clean(m.name,24);
    const face=Number.isInteger(m.face)&&m.face>=0&&m.face<16?m.face:undefined;
    if(r?.state==='blocked')return;
    if(m.op==='voice'){voice?.receive(id,m);return;}
    if(m.op==='request'&&valid(m.ticket)&&name){
      if(r?.state==='friend'){send(id,{op:'accept',ticket:m.ticket,name:book.name,face:book.face});greet(id);return;}
      if(r?.state==='sent'){
        book.contacts[id]={name,face,state:'friend',ticket:m.ticket};
        send(id,{op:'accept',ticket:m.ticket,name:book.name,face:book.face});greet(id);contacts();return;
      }
      if(r?.state==='declined'&&r.ticket===m.ticket){send(id,{op:'reject',ticket:m.ticket});return;}
      if(r?.state==='incoming'&&r.ticket===m.ticket)return;
      book.contacts[id]={name,face,state:'incoming',ticket:m.ticket};
      contacts();
      if(window.frameRoomAndroid){
        surface?.mobileEvent30?.('request',{uid:id,name,private:!!me?.pinSalt||book.phonePreview===false||busy()});
        return;
      }
      flash('Заявка в друзья',name+' · '+short(id),'Заявки',()=>surface?surface.requests():desk.requests(),true);return;
    }
    if(r?.state!=='friend'&&m.op==='join'){warning('Запрос от неизвестного профиля');return;}
    if(!r)return;
    if(m.op==='cancel'&&r.state==='incoming'&&m.ticket===r.ticket){delete book.contacts[id];contacts();return;}
    if(m.op==='reject'&&r.state==='sent'&&m.ticket===r.ticket){delete book.contacts[id];contacts();flash('Заявка отклонена');return;}
    if((m.op==='accept'||m.op==='friend')&&r.state==='sent'&&m.ticket===r.ticket&&name){
      r.state='friend';r.name=name;r.face=face;contacts();greet(id);
      if(m.op==='friend'){receivePresence(id,m.presence??'online');receiveCard(id,m);}
      flash('Теперь вы друзья',window.frameRoomAndroid?name:name+' · '+short(id),window.frameRoomAndroid?'':'Друзья',()=>surface?surface.friends():navigate('people'),true);return;
    }
    if(r.state!=='friend')return;
    switch(m.op){
      case 'presence':receivePresence(id,m.presence);break;
      case 'pushRoute':return surface?.pushRoute?.(id,m,slot);
      case 'chat':
        if(m.body?.op==='batch'&&(!integrated||direct(id)||!reply?.batch))return;
        if(m.body&&typeof m.body==='object')surface?.receive(id,m.body,true,reply);
        break;
      case 'friend':
        // Pre-2.3.4 peers did not include a status in the greeting.
        receivePresence(id,m.presence??'online');
        receiveCard(id,m);
        break;
      case 'remove':
        routes?.forget(id);voice?.gone(id);clearReturn(id);
        if(restoring?.saved.host===id)cancelRestore();
        revoke(id,'lost');invited.delete(id);forget(id);delete book.contacts[id];
        portraitChanged(id);portraitEvent(id,'withdraw');contacts();break;
      case 'room':roomAd(id,m.room);break;
      case 'restarting':peerRestart(id,m);break;
      case 'decline':
      case 'delivered':{
        const i=invited.get(id);if(!i||i.nonce!==m.token)return;
        if(m.op==='decline'&&!i.entered)invited.delete(id);else i.delivered=true;
        draw();break;
      }
      case 'join':requestEntry(id,m);break;
      case 'admit':
      case 'denied':joinResult(id,m);break;
      case 'closed':closedByHost(id,m);break;
      case 'leave':{
        const item=admissions.get(id);
        if(item&&item.token===m.token&&item.session===m.session)revoke(id,'left');
        break;
      }
      case 'signal':signal(id,m);break;
    }
  }
  function request(code,person){
    const id=code.toLowerCase().replace(/[\s-]/g,'');
    if(!valid(id)){flash('Проверьте код','Нужны все 32 символа кода из раздела «Друзья».');return;}
    if(id===me.id){flash('Это ваш собственный код');return;}
    const r=book.contacts[id];
    if(r?.state==='friend'){flash('Этот человек уже в друзьях');return;}
    if(r?.state==='incoming'){flash('Вам уже пришла заявка','Нажмите «Принять» рядом с именем.');return;}
    if(r?.state!=='sent'){
      const face=person?.face;
      book.contacts[id]={state:'sent',ticket:random(16),name:clean(person?.name,24),
        face:Number.isInteger(face)&&face>=0&&face<16?face:undefined};
    }
    $('friendCode').value='';$('addFriendBox').close();contacts();
    if(online(id))greet(id);else net.dial(id,true);
    flash('Заявка создана','Оставьте приложение открытым. Заявка доставится, когда вы оба будете в сети.');
    return true;
  }
  function accept(id){
    const r=book.contacts[id];if(r?.state!=='incoming')return;
    r.state='friend';send(id,{op:'accept',ticket:r.ticket,name:book.name,face:book.face});
    greet(id);contacts();show('flash',false);
    if(!online(id))net.dial(id,true);
  }
  function reject(id){
    const r=book.contacts[id];if(!r||!['sent','incoming'].includes(r.state))return;
    if(r.state==='incoming'){
      r.state='declined';send(id,{op:'reject',ticket:r.ticket});
    }else {
      send(id,{op:'cancel',ticket:r.ticket});delete book.contacts[id];
      if(!voice?.pending(id))net.s?.stopViewing?.(streamCode(id));
    }
    contacts();show('flash',false);
  }
  function remove(id){
    if(!anyone(id))return;
    if(room){flash('Сначала завершите эфир','Так удалённый друг не сохранит доступ к текущему показу.');return;}
    confirmAction('Удалить и заблокировать?',book.contacts[id].name+' больше не сможет звонить вам и видеть ваши комнаты. Чтобы добавить снова, введите код друга и отправьте заявку.',()=>{
      if(room)return;
      if(restoring?.saved.host===id)cancelRestore();
      voice?.gone(id);send(id,{op:'remove'});
      routes?.forget(id);if(id===meshId)mesh?.close();
      book.contacts[id]={state:'blocked'};
      portraitChanged(id);portraitEvent(id,'withdraw');
      forget(id);contacts();net.s?.stopViewing?.(streamCode(id));net.forget(id);
    });
  }

  function roomEditor(r){
    if(prepared||phase==='starting'||(room?.id===r?.id&&r))return;
    if(r&&voice?.state().roomId===r.id)return flash('Сначала выйдите из голосового канала.');
    $('roomMode').disabled=$('who').open;
    $('roomMode').value=r?.voice?'voice':'cinema';
    editID=r?.id||'';put('roomFormTitle',r?'Изменить комнату':'Новая комната');
    $('roomName').value=r?.name||'';$('access').value=r?.open?'open':'private';
    const theme=r?.theme||(r?'sunset':['sunset','city','planet'][book.rooms.length%3]);
    for(const radio of document.querySelectorAll('input[name="theme"]'))radio.checked=radio.value===theme;
    show('deleteRoom',!!r);
    $('access').onchange();$('editRoom').showModal();$('roomName').focus();
  }

  function saveRoom(e){
    e.preventDefault();
    const name=clean($('roomName').value,32);
    if(!name||book.rooms.some(r=>r.id!==editID&&r.name.toLowerCase()===name.toLowerCase())){
      put('roomHint','Введите уникальное название комнаты.');return;
    }
    let r=book.rooms.find(x=>x.id===editID);
    if(!r){r={id:random(10)};book.rooms.push(r);}
    if(phase==='starting'||room?.id===r.id||voice?.state().roomId===r.id)return;
    r.voice=!$('roomMode').disabled&&$('roomMode').value==='voice';
    r.theme=document.querySelector('input[name="theme"]:checked')?.value||'sunset';r.name=name;r.open=$('access').value==='open';save();
    $('editRoom').close();
    const choosing=$('who').open;
    destinations(busy()||choosing||r.voice?$('target').value:r.id);
    if(choosing)desk.selectRoom(r.id);
    draw();opts.render();
  }

  $('deleteRoom').onclick=()=>{
    const r=book.rooms.find(x=>x.id===editID);
    if(!r||room?.id===r.id)return;
    confirmAction('Удалить комнату?','Комната «'+r.name+'» исчезнет из вашего списка.',()=>{
      if(room?.id===r.id||voice?.state().roomId===r.id||phase==='starting')return;
      $('editRoom').close();
      book.rooms=book.rooms.filter(x=>x.id!==r.id);save();destinations();navigate('cast');opts.render();
    });
  };
  // A call screen is ephemeral. Membership, never an invitation or a public
  // stream URL, is the only way to see it. A viewer still chooses to watch.
  function chooseCallShare(key,sid){
    const scope=voice?.scope();
    if(!me||!sid||sid!==scope?.sid||!key||typeof key!=='string'||prepared||restoring||grant||
       watching&&!sameCallViewer(sid))return false;
    if(callTarget)return callTarget.voiceSid===sid&&callTarget.roomKey===key;
    const phonePreview=phase==='ready'&&opts.kind()==='phone';
    if(phase!=='idle'&&!phonePreview||room||opts.busy())return false;
    previousTarget=$('target').value;
    // roomKey is local to this client's UI. Only voiceSid travels with the offer.
    callTarget={id:'voice',roomKey:key,voiceSid:sid,name:scope.title,theme:'city',open:false};
    destinations('voice');return true;
  }
  function shareInCall(){
    const scope=voice?.scope();
    if(!scope||callTarget||phase!=='idle'||watching||grant||opts.busy()||$('shareSheet').open)return;
    previousTarget=$('target').value;
    callTarget={id:'voice',voiceSid:scope.sid,name:scope.title,theme:'city',open:false};
    destinations('voice');desk.shareVoice();
  }
  let endingCallScreen=false;
  function syncCallScreen(){
    if(endingCallScreen)return;
    const scope=voice?.scope();
    if(callTarget&&scope?.sid!==callTarget.voiceSid){
      endingCallScreen=true;
      try{opts.stop();}finally{endingCallScreen=false;}
    }
    if(room?.voiceSid&&scope){
      const {voiceSid}=room;
      for(const id of screenAudience)if(!voice?.member(voiceSid,id)){
        screenAudience.delete(id);revoke(id,'left');advertise(id);
      }
      for(const id of scope.ids)if(!screenAudience.has(id)){
        screenAudience.add(id);advertise(id);
      }
    }
    for(const [id,a] of available)if(a.voiceSid&&!voice?.member(a.voiceSid,id)){
      posters.delete(id);available.delete(id);
    }
    syncPosters();
    if(grant?.voiceSid&&!voice?.member(grant.voiceSid,grant.id))cancelGrant(grant.token);
    if(watching?.voiceSid&&!voice?.member(watching.voiceSid,watching.id))closeViewer();
  }
  function draw(){
    if(window.frameRoomAndroid&&voice?.busy()&&$('flashHead').textContent==='Теперь вы друзья')show('flash',false);
    syncCallScreen();
    FrameRelaySettings.setBusy(!!watching||!!grant||['starting','live','paused'].includes(phase));
    safety.refresh();put('codeText',me?formatCode(me.id):'');
    inboxUI();desk.render();voice?.refresh();surface?.update();
  }
  function connectMesh(options){
    if(!me||!book||!window.frameRoomConnect||mesh)return;
    const self=me,cache=book,expected=options.expectedId,current=++meshGeneration;
    let confirmed='';
    // Changing a PIN replaces the in-memory key object, not the identity.
    const currentProfile=()=>meshGeneration===current&&me?.id===self.id&&book===cache;
    const allowed=id=>currentProfile()&&valid(id)&&id!==me.id&&(!options.automatic||meshSaved(id))&&
      (!expected||expected===id)&&book.contacts[id]?.state!=='blocked';
    async function storeContact(id,next){
      const prior=book.contacts[id];
      book.contacts[id]=next;
      try{await save();}catch(error){
        if(cache.contacts[id]===next){
          if(prior)cache.contacts[id]=prior;else delete cache.contacts[id];
        }
        throw error;
      }
      if(!currentProfile()||cache.contacts[id]!==next)throw Error('Closed');
    }
    const recovery=meshProfiles?{
      all:()=>currentProfile()?meshRecoveryList(expected||options.preferred?.(),confirmed):[],
      async save(id,value){
        const entry=resumeEntry(value),previous=savedMesh(id);
        if(!currentProfile()||!previous||value!==null&&(!entry||previous.secret!==entry.secret))
          throw Error('Contact unavailable');
        const next={...book.contacts[id]};
        if(entry)next.meshResume=entry;else delete next.meshResume;
        await storeContact(id,next);
      }
    }:undefined;
    mesh=window.FrameConnect.open({...options,platform:'windows',identity:credential(me),recovery,relayOnly:prefs.relayOnly,
      name:book.name,face:book.face,verifier:archives.verifier,allowed,
      canCall:ongoing=>!busy()&&!watching&&!grant&&!changingKey&&
        !(ongoing?voice?.legacyBusy():voice?.busy())&&options.canUseMic(),
      remember:async (peer,value=null)=>{
        const entry=recovery&&resumeEntry(value);
        if(options.automatic||!allowed(peer.id)||value!==null&&!entry)throw Error('Contact unavailable');
        const next={...book.contacts[peer.id],state:'friend',mesh:true,name:clean(peer.name,24),face:peer.face};
        if(entry)next.meshResume=entry;else delete next.meshResume;
        await storeContact(peer.id,next);
        confirmed=peer.id;
        net?.links.get(peer.id)?.drop();
      },
      packet:(id,m)=>{
        if(id!==meshId||!allowed(id)||!direct(id))return;
        if(m.op==='chat'){
          const b=m.body,body=b?.body;
          if(!valid(b?.tag)||!['begin','ack','reject'].includes(b.op))return;
          if(b.op==='begin'&&(body?.a!==''||body.file||!['message','receipt'].includes(body?.kind)||
             body.author!==id||body.targets?.length!==1||body.targets[0]!==me.id)){
            send(id,{op:'chat',body:{op:'reject',tag:b.tag}});return;
          }
          return surface?.receive(id,b,true);
        }
        if(m.op==='presence')receivePresence(id,m.presence);
        if(m.op==='remove'){mesh?.close();receive(id,m);}
      },
      onState:s=>{
        if(!mesh||!allowed(s.peer.id)||!direct(s.peer.id))return;
        const first=!meshId,changed=meshPhase!==s.phase||meshId!==s.peer.id;
        confirmed='';
        meshId=s.peer.id;meshPhase=s.phase;
        if(changed){
          meshPresence='offline';
          if(meshPhase==='online')sendPresence(meshId);
          draw();
          if(first)options.ready(meshId);
        }
        voice?.meshChanged(meshId);
      },
      onClose:(reason,retry)=>{
        if(!currentProfile())return;
        meshGeneration++;
        const id=meshId;mesh=null;meshId='';meshPhase='';meshPresence='offline';
        if(id){voice?.meshChanged(id);draw();}
        options.onClose(reason,retry===true&&meshSaved(id));
      }
    });
    return mesh;
  }
  // Group signatures never reuse a transport or profile-recovery transcript.
  // The root public key and any verified recovery chain travel with the proof.
  function groupBytes(id,text){
    if(!valid(id)||typeof text!=='string'||!text.length||text.length>131072||
       encoder.encode(text).length>131072)throw Error('Invalid group data');
    return encoder.encode(JSON.stringify(['FrameRoom/group/v1',id,text]));
  }
  function groupApi(){
    const profile=book,owner=me?.id;
    const active=()=>!!owner&&book===profile&&owner===me?.id&&!signingOut&&!changingKey&&!standalone;
    return {
      groupOnline:id=>active()&&!!groupPath(id),
      groupPath:id=>active()?groupPath(id):undefined,
      groupDial:id=>active()&&groupDial(id),
      groupSend:(id,body)=>active()&&net?.groupSend(id,body)===true,
      async groupSign(text){
        if(!active())throw Error('No group profile');
        const identity=me,data=groupBytes(owner,text);
        const sig=await crypto.subtle.sign(signature,identity.key,data);
        if(!active()||identity!==me)throw Error('Profile closed');
        return {pub:identity.pub,signature:to64(sig),
          ...(identity.trail?{trail:identity.trail.map(({pub,sig})=>({pub,sig}))}:{})};
      },
      async groupVerify(id,text,proof){
        try{
          if(!active()||!proof||typeof proof!=='object'||Array.isArray(proof)||
             typeof proof.signature!=='string'||proof.signature.length!==88)return false;
          const data=groupBytes(id,text),sig=decode(proof.signature);
          if(sig.length!==64||to64(sig)!==proof.signature)return false;
          const key=await archives.verifier(id,proof.pub,proof.trail);
          return await crypto.subtle.verify(signature,key,sig,data)&&active();
        }catch{return false;}
      }
    };
  }
  const groupPath=id=>net?.groupLink(id)?.dc;
  const groupDial=(id,slot)=>net?.groupDial(id,slot)===true;
  function setupVoice(){
    const person=id=>{
      if(!anyone(id))return null;
      const r=book.contacts[id];
      return {id,name:r.name,face:r.face??(parseInt(id.slice(0,2),16)%16),online:online(id),presence:presenceOf(id)};
    };
    return window.createFrameVoice({
      self:()=>({id:me.id,name:book.name,face:book.face??3}),
      friend:person,friends:()=>friends().map(([id])=>person(id)),
      // Private playback preferences belong to this unlocked profile only.
      playbackLevels:()=>book.playbackLevels,
      saveLevels:levels=>{book.playbackLevels=levels;save();},
      // A full client reserves the camera transceiver on audio calls too.
      // The established personal session remains available for text and
      // for voice with compact clients or when only native Mesh is reachable.
      fullVoice:id=>!!window.frameRoomFullMedia&&!direct(id)&&routes?.mode!=='udp'&&!!net?.links.has(id),
      online,mesh:meshLink,personalPath:id=>routes?.current(id),strictPath:id=>routes?.mode==='udp'||!!routes?.known(id)&&routes.mode!=='auto',permitted:id=>!['blocked','declined'].includes(book.contacts[id]?.state),
      // The same identity proof is required for a guest as for a friend.
      // A call never writes the guest's ID into the address book.
      account:data=>account?.control(data),
      transferable:()=>!busy()&&!watching&&!grant&&!opts.busy()&&routes?.mode!=='udp',
      ownSlot:()=>!!net?.cb.secondary,
      groupMember:(address,id)=>surface?.groupMember?.(address,id)===true,
      groupCan:(address,id,perm='voice')=>surface?.groupCan?.(address,id,perm)===true,
      groupOnline:id=>!!groupPath(id),groupDial,
      channelAllowed:()=>routes?.mode!=='udp'&&(!(prefs.relayOnly||routes?.mode==='turn')||!!net?.cb.relay),
      slot:id=>net?.links.get(id)?.secondary,
      control:(id,slot)=>net?.link(id,slot)?.dc,
      probe:(id,slot,waiting)=>net?.probe(net.link(id,slot),waiting),
      repairLink:(id,slot,stillCurrent)=>{
        const active=net;
        return !!active&&typeof stillCurrent==='function'&&active.repairLink(id,slot,()=>
          net===active&&active.book===book&&!!me&&!direct(id)&&routes?.mode!=='udp'&&
          (!(prefs.relayOnly||routes?.mode==='turn')||active.cb.relay)&&stillCurrent());
      },
      mediaStall:()=>{if(net)net.quality.media++;},
      voiceRepair:connected=>{if(net)net.quality[connected?'resumed':'voice']++;},
      dial:(id,slot)=>net?.dial(id,true,slot),receiveScreen,
      release:id=>{
        const link=net?.links.get(id);
        if(link&&!book.contacts[id])queueMicrotask(()=>{
          if(!book.contacts[id]&&!voice?.pending(id)&&net?.links.get(id)===link&&!net.retainGroup(id,link))link.drop();
        });
      },
      config:(id,slot)=>transport(id,null,null,null,slot).configuration,
      send:(id,msg,slot,retryAddition=false)=>{
        const link=net?.link(id,slot);
        if(link?.send({...msg,op:'voice'}))return true;
        // The coordinator can retry an addition without leaving an old
        // grant in place. Revocations and teardown must still fail closed.
        if(retryAddition&&msg.type==='members')return false;
        // An undeliverable roster could leave a stale screen grant on a
        // remote guest. Closing this link makes both ends retire it.
        if(link&&['members','sync','handoff','end','leave'].includes(msg.type))queueMicrotask(()=>link.drop());
        return false;
      },
      notify:(id,address,personal,sid,until)=>{
        if(window.frameRoomAndroid){
          if(personal&&!address&&sid)return phoneAlert(id,'call','',sid,'','',until);
          return;
        }
        if(address&&surface?.mutedChannelInvite?.(id,address,true))return;
        // Keep the live invitation available if the window is minimized mid-ring.
        if(!canNotify()||!desktopCards&&!document.hidden&&document.hasFocus())return;
        try{
          if(window.FrameWeb)return personal&&!address?window.FrameWeb.notify('calls',sid,me?.pinSalt||busy()?null:id):undefined;
          const n=surface?.nativeNotice30?.('call',{sid,until,name:nameOf(id)})||new Notification('Входящий звонок',{body:nameOf(id),icon:'stream/icon.svg',
            silent:!!surface&&document.body.hasAttribute('data-lumo')});
          n.onclick=()=>{n.close();window.focus();};
          return n;
        }catch{}
      },
      allowed:()=>!loading&&!changingKey&&!restoring&&!prepared&&!$('pinBox').open&&
        !document.body.hasAttribute('data-updating'),
      screen:id=>!!available.get(id)?.voiceSid&&!busy()&&!grant&&(!watching||watching.id===id),
      screenMode:()=>watching?.voiceSid?'viewer':grant?.voiceSid?'pending':room?.voiceSid?'host':'',
      stopWatch:closeViewer,stopShare:()=>opts.stop(),
      clearAlert:()=>{if(['Вызов отклонён.','Друг сейчас занят.','Разговор завершён.'].includes($('flashHead').textContent))show('flash',false);},
      watch:id=>{if(watching?.id!==id)join(id);},
      sharing:busy,show:()=>navigate('live'),share:shareInCall,
      canShare:()=>phase==='idle'&&!watching&&!grant&&!opts.busy(),
      active:opts.voiceActive,draw,flash
    });
  }
  // Do not expose a message, profile name, group or channel title on the
  // lock screen. An open notification coalesces arrivals for one channel.
  const channelNotices=new Map();
  function clearChannelNotice(key){
    if(key===undefined){
      for(const k of channelNotices.keys())clearChannelNotice(k);
      return;
    }
    const item=channelNotices.get(key);if(!item)return;
    channelNotices.delete(key);clearTimeout(item.timer);
    item.note.onclick=null;item.note.onclose=null;
    try{item.note.close();}catch{}
  }
  function phoneAlertsOn(){
    return !!book&&(book.phoneAlerts===true||book.phoneAlerts!==false&&window.FrameAndroid?.capabilities?.notifications===true);
  }
  function notifyScreen(id,info,invite){
    if(!anyone(id)||myPresence()==='dnd'||myPresence()==='invisible'||!surface||
       surface.mutedChannelInvite?.(id,info.roomKey,false))return;
    const current=surface,session=info.session;
    const open=()=>{
      if(current===surface&&anyone(id)&&available.get(id)?.session===session&&!watching&&!grant&&phase==='idle')
        current.showOffer?.(id,true);
    };
    const label=invite?'Приглашение к показу':'Показ экрана';
    const text=invite?'Приглашает посмотреть экран':'Начал показ экрана';
    if(window.frameRoomAndroid){
      if(book.phoneShares===false||book.phoneAlerts===false)return;
      const visible=!me?.pinSalt&&book.phonePreview!==false&&!busy();
      if(window.FrameAndroid?.foreground){
        if(!current.showOffer?.(id))current.mobileEvent30?.('share',{uid:id,private:!visible,name:nameOf(id),open});
      }else if(phoneAlertsOn())window.FrameAndroid?.privateNotice?.('share',visible?nameOf(id):'',visible?text:'',a=>{
        if(a==='open'&&phoneAlertsOn()&&book.phoneShares!==false)open();
      });
    }else if(desktopCards&&canNotify()){
      const n=current.nativeNotice30?.('share',{from:id,name:nameOf(id),text,label});
      if(n)n.onclick=open;
    }
  }
  function phoneAlert(id,kind,preview='',sid='',channelKey='',channelName='',until){
    if(!window.frameRoomAndroid||!window.FrameAndroid?.privateNotice||
       !book||book.phoneAlerts===false||!anyone(id)||myPresence()==='dnd')return;
    if(kind==='channel'&&(!channelKey||book.phoneChannels===false||!online(id)||myPresence()==='invisible'))return;
    const profile=book,current=surface,show=!me?.pinSalt&&!busy()&&(kind==='call'?showCaller():profile.phonePreview!==false);
    if(kind==='message'||kind==='channel')current?.mobileEvent30?.(kind,{uid:id,name:nameOf(id),key:channelKey,private:!show});
    if(!phoneAlertsOn())return;
    const options=current?.phoneOptions30?.(id,kind,channelKey,sid,show)||{};
    // A person's name and a channel can both contain a middle dot.
    // Keep them separate all the way to Android's conversation template.
    if(show&&kind==='channel'&&!options.destination)options.destination=channelName;
    return window.FrameAndroid.privateNotice(kind,show?nameOf(id):'',show?preview:'',(action,value)=>{
      if(profile!==book||current!==surface||!phoneAlertsOn()||!anyone(id)||myPresence()==='dnd')return;
      if(['reply','read','snooze'].includes(action)&&options?.actions&&show&&!busy()&&!me?.pinSalt)
        return current?.phoneReply30?.(id,sid,value,false,action,channelKey,options.scope);
      if(kind==='call')current?.phoneCallAction?.(sid,action);
      else if(action==='open')current?.openPhoneNotice?.(id,channelKey);
    },show&&kind==='message'?profile.phoneLock:undefined,kind==='channel'?undefined:sid,until,profile.phoneQuick!==false,options);
  }
  function notifyDirect(id,text,mid){
    if(window.frameRoomAndroid)return phoneAlert(id,'message',text,mid);
    if(!canNotify()||!anyone(id)||!surface||!desktopCards&&!document.hidden&&document.hasFocus())return;
    try{
      const current=surface;
      if(window.FrameWeb)return window.FrameWeb.notify('chats',mid,me?.pinSalt||busy()?null:id,text);
      const note=current.nativeNotice30?.('message',{from:id,mid,text,name:nameOf(id),
        label:'Новое личное сообщение'})||new Notification('FrameRoom',{body:'Новое личное сообщение',icon:'stream/icon.svg',
        tag:'direct-'+mid,silent:true});
      note.onclick=()=>{
        note.close();
        if(current!==surface||!anyone(id))return;
        window.focus();current.openPhoneNotice(id);
      };
      if(!desktopCards)setTimeout(()=>note.close(),12000);
    }catch{}
  }
  function notifyChannel(key,mid,author){
    if(window.frameRoomAndroid)return;
    const current=surface;
    if(window.FrameWeb||!current||!canNotify()||!desktopCards&&channelNotices.has(key)||
        !document.body.hasAttribute('data-lumo')||!desktopCards&&!document.hidden&&document.hasFocus())return;
    try{
      // The app sound controller alone decides whether a cue should play.
      const note=current.nativeNotice30?.('channel',{key,mid,author,label:'Новое сообщение в канале'})||
        new Notification('FrameRoom',{body:'Новое сообщение в канале',icon:'stream/icon.svg',silent:true});
      if(note.suppressed)return;
      const item={note,timer:desktopCards?null:setTimeout(()=>clearChannelNotice(key),12000)};
      channelNotices.set(key,item);
      note.onclose=()=>{
        if(channelNotices.get(key)===item){channelNotices.delete(key);clearTimeout(item.timer);}
      };
      note.onclick=()=>{
        if(current!==surface||channelNotices.get(key)!==item)return;
        clearChannelNotice(key);window.focus();current.openChannelAlert(key);
      };
    }catch{}
  }
  function requireIdle(){
    if(!canEdit()||$('pinBox').open||document.body.hasAttribute('data-updating'))
      archives.fail('Завершите звонок, показ или обновление и повторите попытку.');
  }
  async function verifyProfilePin(pin){
    if(!me.pinSalt)return;
    const storageKey=await FrameSafety.pinKey(pin,me.pinSalt);
    const sample=await seal(me,'{}');
    try{await unseal({...sample,storageKey});}
    catch{archives.fail('Проверьте текущий PIN профиля.');}
  }
  async function exportProfile(pin,code,history){
    requireIdle();
    if(!me||!book)archives.fail('Сначала откройте профиль.');
    changingKey=true;
    try{
      await verifyProfilePin(pin);
      await save();
      const records=history?await history():[];
      const copy=structuredClone(book);
      delete copy.signingTrail;
      delete copy.companion;delete copy.accountDevice;delete copy.accountVersions;delete copy.accountRetired;delete copy.accountNext;
      // The message catalog owns history. Never embed or replay the old mobile queue.
      delete copy.directHistory;delete copy.mobileOutbox;delete copy.mobileImported;
      for(const contact of Object.values(copy.contacts))delete contact.meshResume;
      if(!history)copy.chatSecret=to64(crypto.getRandomValues(new Uint8Array(32)));
      else if(!records.length)archives.fail('Нет каталога переписки. Снимите галочку с чатов для копии профиля.');
      return await archives.pack(me,copy,prefs.relayOnly,records,code);
    }finally{changingKey=false;}
  }
  async function inspectProfile(file,code,checkHistory,device=null){
    requireIdle();
    const {identity,book:copy,relayOnly,created,records,secret}=await archives.read(file,code);
    if(me&&identity.id!==me.id)archives.fail('Этот файл относится к другому профилю.');
    const {records:history,messages,files}=records.length?await checkHistory(records,identity.id,secret):
      {records:[],messages:0,files:0};
    const info={id:identity.id,name:copy.name,created,messages,files,withHistory:records.length>0,
      friends:Object.values(copy.contacts).filter(p=>p.state==='friend').length};
    if(me)return info;
    info.install=async (pin,confirmLogin)=>{
      requireIdle();
      if(me||typeof pin!=='string'||pin!==''&&!/^\d{6,12}$/.test(pin))archives.fail('Проверьте профиль и новый PIN.');
      loading=true;
      try{
        const pinSalt=pin?crypto.getRandomValues(new Uint8Array(16)):null;
        const storageKey=pinSalt?await FrameSafety.pinKey(pin,pinSalt):
          await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
        // Keep restored data together. Avoid enabling direct connections
        // on a device that had a stricter privacy setting.
        delete copy.companion;delete copy.accountDevice;delete copy.accountVersions;delete copy.accountRetired;delete copy.accountNext;
        if(device){
          if(typeof confirmLogin!=='function')archives.fail('Подключение прервано. Повторите вход по QR-коду.');
          copy.accountDevice={address:device.address,secret:device.secret};
          // Notification consent and the local PIN belong to this installation.
          delete copy.phoneAlerts;delete copy.alerts;
        }
        delete copy.directHistory;delete copy.mobileOutbox;delete copy.mobileImported;
        // A restored archive cannot authorize an automatic connection.
        for(const contact of Object.values(copy.contacts))delete contact.meshResume;
        copy.signingTrail=identity.trail;
        copy.historyInProfile=true;
        copy.restorePrivacy={relayOnly};
        const local={...identity,pinSalt,storageKey,session:random(16)};
        const record=await seal(local,JSON.stringify(copy));
        if(device)record.pendingLogin=true;
        await unseal({...record,storageKey});
        const db=await database();
        try{await storeProfile(db,record,true,history);}
        catch(e){
          if(e?.name==='ConstraintError')archives.fail('Здесь уже есть профиль. Данные не изменены.');
          throw e;
        }finally{db.close();}
        if(device){
          let activated;
          try{
            activated=await confirmLogin();
            await finishSession(local,'activate');
          }catch(e){
            await finishSession(local,'abort').catch(()=>{});
            throw e;
          }
          await activated();
          loading=false;
          await open(null,null,null,{identity:local,book:copy});
        }
      }finally{loading=false;}
    };
    return info;
  }
  async function changeLocalPhone(park,pin,validView){
    if(!window.frameRoomPwa||typeof validView!=='function'||!validView())return;
    const owner=me;
    const check=()=>{
      requireIdle();
      if(!validView()||owner!==me||signingOut||activating||book?.accountDevice||book?.accountNext||
        !!owner!==park||waitingPhone===park||surface?.webEnabled())
        archives.fail('Проверьте состояние профиля и отключите уведомления на iPhone.');
    };
    check();
    if(park){
      await verifyProfilePin(pin);
      check();
      await save();
      check();
    }
    const reg=await window.FrameWeb.registration;
    if(await reg?.pushManager?.getSubscription())archives.fail('Сначала отключите уведомления в профиле iPhone.');
    await window.FrameWeb.setPreviews([]);
    await window.FrameWeb.wake?.clear();
    for(const notice of await reg?.getNotifications?.()||[])notice.close();
    check();
    // Close incoming work first, then flush the encrypted chat catalog. A
    // failure before or during the move reopens the original stored identity.
    signingOut=true;document.body.inert=true;document.body.style.visibility='hidden';
    try{
      net?.close();net=null;
      const flushed=await surface?.destroy();surface=null;
      voice?.destroy();voice=null;
      await writes;
      if(flushed===false)throw Error('History not saved');
      await movePhone(park?owner:null);
    }finally{location.reload();}
  }
  // A linked phone can obtain a fresh login from its PC. A phone-only
  // identity has no recovery service, so keep it sealed in the local slot.
  async function logoutPhone(pin,validView){
    if(!window.frameRoomPwa||!me||!book||typeof validView!=='function')return;
    const owner=me,binding=book.accountDevice;
    const check=()=>{
      requireIdle();
      if(!validView()||owner!==me||binding!==book?.accountDevice||activating||book?.accountNext||!binding&&waitingPhone)
        archives.fail('Профиль изменился. Закройте окно и повторите попытку.');
    };
    check();
    let protect;
    if(owner.pinSalt)await verifyProfilePin(pin);
    else if(!binding){
      if(!/^\d{6,12}$/.test(pin))archives.fail('Нужен PIN от 6 до 12 цифр.');
      const pinSalt=crypto.getRandomValues(new Uint8Array(16));
      protect={pinSalt,storageKey:await FrameSafety.pinKey(pin,pinSalt)};
    }
    check();
    await save();
    check();
    // Release this phone only, while its local credentials are still available.
    try{await surface.endPhoneDelivery();}
    catch{archives.fail('Выход не завершён. Проверьте интернет и повторите попытку, чтобы отключить доставку на iPhone.');}
    check();
    signingOut=true;rendition=null;stopProbe();
    document.body.inert=true;document.body.style.visibility='hidden';
    try{
      account?.close();account=null;
      net?.close();net=null;
      const flushed=await surface.destroy();surface=null;
      voice?.destroy();voice=null;
      await writes;
      if(flushed===false)throw Error('History not saved');
      if(binding)await finishSession(owner,'phoneExit');
      else{
        const locked=protect?await seal({...owner,...protect},JSON.stringify(book)):null;
        await movePhone(owner,locked);
      }
      try{
        sessionStorage.removeItem('fr-session-replaced');
        localStorage.setItem('frameroom.phone.logout',random(16));
      }catch{}
    }finally{location.reload();}
  }
  if(window.frameRoomPwa){
    // The PWA can also be open in another tab sharing this installation.
    window.addEventListener('storage',e=>{
      if(e.key!=='frameroom.phone.logout'||!e.newValue||signingOut)return;
      signingOut=true;document.body.inert=true;document.body.style.visibility='hidden';
      location.reload();
    });
  }
  async function replaced(device,ack){
    if(signingOut||!me||!book||book.accountDevice!==device)return;
    signingOut=true;rendition=null;
    stopProbe();
    // Never send a blanket push-route removal to friends here. Their
    // current route might already point to the newly enrolled phone.
    const who=me.id,android=window.FrameAndroid;
    document.body.inert=true;
    document.body.style.visibility='hidden';
    const disable=async()=>{
      if(window.FrameWeb)return surface?.webUnsubscribe?.();
      if(!android)return;
      android.privateNotice?.('clear');
      if(!android.pushCapabilities)await new Promise(resolve=>{
        const done=()=>{window.removeEventListener('frameroompush',done);resolve();};
        window.addEventListener('frameroompush',done);setTimeout(done,1500);
      });
      if(android.pushCapabilities?.profile===who)await android.push('pushDisable',{profile:who});
    };
    try{
      const pending=disable().catch(()=>{});
      devices?.close();devices=null;
      net?.close();net=null;mesh?.close();
      await surface?.destroy();surface=null;
      voice?.destroy();voice=null;
      await writes;
      await finishSession(me,'logout');
      await pending;
      try{sessionStorage.setItem('fr-session-replaced','1');}catch{}
      ack();
      await new Promise(resolve=>setTimeout(resolve,200));
    }finally{
      account?.close();location.reload();
    }
  }
  function startAccount(){
    account?.close();
    watchLogin();
    if(standalone||!book?.accountDevice||!surface)return;
    account=FrameAccountLink.sync({book,uid:me.id,phone:accountPhone,relay:()=>prefs.relayOnly,
      save,validAvatar,validArt,history:surface.accountHistory,logout:replaced,
      voice:data=>voice?.deviceMessage(data),voiceStatus:on=>voice?.deviceStatus(on),
      remove:id=>{routes?.forget(id);net?.forget(id);voice?.gone(id);forget(id);portraitEvent(id,'withdraw');},
      update:()=>{
        avatarVersion++;draw();surface?.pushChanged?.();
        for(const [id] of friends())greet(id);
        net?.refresh();
      }});
    surface.profileSaved?.();
  }
  function stopProbe(){
    clearTimeout(probeTimer);clearTimeout(probeExpiry);loginProbe?.close();loginProbe=null;
  }
  // Recover a lost final QR acknowledgement. Only an activated installation
  // can open an authenticated sync channel. Pending imports never start one.
  function watchLogin(){
    stopProbe();
    const next=book?.accountNext;
    if(!next||standalone||signingOut)return;
    const left=next.until-Date.now();
    const expire=()=>{
      if(next!==book.accountNext)return;
      stopProbe();delete book.accountNext;save().catch(()=>{});
    };
    if(!(left>0&&left<=600000))return expire();
    probeExpiry=setTimeout(expire,left);
    probeTimer=setTimeout(()=>{
      loginProbe=FrameAccountLink.waitForLogin(next.device,me.id,accountPhone,prefs.relayOnly,()=>activateLogin(next));
    },2000);
  }
  async function activateLogin(next){
    if(activating)return activating;
    const old=book.accountDevice,device=next.device;
    if(signingOut||book.accountNext!==next||next.until<=Date.now())throw Error('Login closed');
    activating=(async()=>{
      const retired=book.accountRetired||[];
      if(old)book.accountRetired=[...retired,old];
      delete book.accountNext;
      book.accountDevice=device;
      try{await save();}catch(e){
        book.accountDevice=old;book.accountRetired=retired;book.accountNext=next;watchLogin();throw e;
      }
      stopProbe();
      if(old&&account)account.replace(old);else startAccount();
      surface?.pushChanged?.();
      if(accountPhone&&!old&&canEdit())connectFriends();
    })();
    try{await activating;}finally{activating=null;}
  }
  async function authorizeAccount(pin,history){
    requireIdle();
    if(!me||!book||standalone)throw Error('No profile');
    const current=me,old=book.accountDevice;
    await verifyProfilePin(pin);requireIdle();
    return async live=>{
      if(current!==me||!live())throw Error('Login closed');
      const key=random(32).toUpperCase(),device=FrameAccountLink.credential();
      const file=await exportProfile(pin,key,history);
      if(current!==me||!live())throw Error('Login closed');
      requireIdle();
      const prepare=async()=>{
        requireIdle();
        if(current!==me||!live()||book.accountDevice!==old)throw Error('Login closed');
        const next={device,until:Date.now()+600000};
        book.accountNext=next;
        try{await save();}catch(e){delete book.accountNext;throw e;}
        watchLogin();
        return ()=>activateLogin(next);
      };
      return {file,key,device,prepare};
    };
  }
  function surfaceApi(){
    return {
      snapshot:state,state,setPresence,devices,screenPoster,
      account:{
        authorize:authorizeAccount,paired:()=>!!book?.accountDevice,online:()=>!!account?.online(),
        waitingPhone:()=>waitingPhone,changeLocalPhone,logoutPhone,
        changed:()=>account?.changed(),binding:()=>book?.accountDevice?.address,
        profileCard:binding=>!signingOut&&account?.profileCard(binding),
        restoreCard:(binding,v,value)=>!signingOut&&account?.restoreCard(binding,v,value),
        inspect:(file,key,device,check)=>inspectProfile(file,key,check,device)
      },
      security:{snapshot,lock,editPin,relay:on=>toggle('relayOnly',on===true),privateOnly:on=>toggle('privateOnly',on===true),
        clear:()=>{history().length=0;if(me)save();safety.refresh();}},
      openMesh:integrated?null:connectMesh,mesh:meshLink,meshSaved,
      transportSettings:integrated?transportSettings:null,transportMode,testLink:()=>{net?.wake(!enabled);routes?.test();},
      notifyChannel,clearChannelNotice,notifyDirect,desktopAlerts,voice:()=>voice,
      notifyLiveChannel:(id,key,name,text,mid)=>phoneAlert(id,'channel',text,mid,key,name),
      enablePhoneAlerts,
      phoneLock(mode){
        if(!window.frameRoomAndroid||!book||me?.pinSalt||book.phonePreview===false||
           !['hidden','sender','text'].includes(mode))return;
        book.phoneLock=mode;
        window.FrameAndroid?.privateNotice?.('clear');
        contacts();
      },
      phoneCaller(on){
        if(!window.frameRoomAndroid||!book||me?.pinSalt)return;
        book.phoneCaller=on===true;
        if(!book.phoneCaller)window.FrameAndroid?.privateNotice?.('clear');
        contacts();
      },
      phoneQuick(on){
        if(!window.frameRoomAndroid||!book||me?.pinSalt)return;
        book.phoneQuick=on===true;
        if(!book.phoneQuick)window.FrameAndroid?.privateNotice?.('clear');
        contacts();
      },
      phoneShares(on){
        if(!window.frameRoomAndroid||!book)return;
        book.phoneShares=on===true;
        if(!book.phoneShares)window.FrameAndroid?.privateNotice?.('clearShare');
        contacts();
      },
      phoneChannels(on){
        if(!window.frameRoomAndroid||!book)return;
        book.phoneChannels=on===true;
        if(!book.phoneChannels)window.FrameAndroid?.privateNotice?.('clearChannel');
        contacts();
      },
      phonePreview(on){
        if(!window.frameRoomAndroid||!book||me?.pinSalt)return;
        book.phoneCaller=showCaller();
        book.phonePreview=on===true;
        if(!book.phonePreview){
          book.phoneLock='hidden';
          window.FrameAndroid?.privateNotice?.('clear');
        }
        contacts();
      },
      avatars,create:(name,face,avatar)=>open(clean(name,24),face,avatar),
      historyInProfile:book?.historyInProfile===true,historySession:me?.session,
      mobileHistory:window.frameRoomAndroid&&book&&!book.mobileImported&&book.directHistory?
        {threads:book.directHistory,outbox:book.mobileOutbox||[],done:async()=>{
          book.mobileImported=true;
          try{await save();}catch{delete book.mobileImported;}
        }}:null,
      backup:{exportProfile,inspectProfile,requireIdle,normalize:archives.normalize,
        newCode:()=>random(32).toUpperCase().match(/.{8}/g).join('-'),pin:()=>!!me?.pinSalt},
      request,accept,reject,remove,
      // A directory entry must never undo a local block. Re-adding a
      // removed contact still requires explicitly entering their code.
      relationship:id=>valid(id)&&book?.contacts[id]?.state||'none',
      requestParticipant:(id,person)=>!!(me&&valid(id)&&id!==me.id&&!book.contacts[id]&&
        request(id,voice?.pending(id)?voice.profile(id):person)),
      rename:(name,face,avatar=book?.avatar,art)=>{
        const n=clean(name,24);
        if(!n||!me||!Number.isInteger(face)||face<0||face>15)return false;
        if(avatar&&!validAvatar(avatar))return false;
        if(art!==undefined){
          if(!validArt(art)||art.motion&&!avatar)return false;
          rendition=null;setArt(art);avatarVersion++;
        }else if(avatar!==book.avatar||face!==book.face)clearMotion();
        if((book.avatar||null)!==(avatar||null)){
          if(avatar)book.avatar=avatar;else delete book.avatar;
          avatarVersion++;
        }
        book.name=n;book.face=face;profileEdited();
        return true;
      },
      ...groupApi(),
      send:(id,body)=>!!me&&anyone(id)&&send(id,{op:'chat',body}),
      videoPreviews:()=>!!me&&!prefs.relayOnly&&routes?.mode!=='turn',
      // Optional covers never dial, wake a peer or use Mesh / TURN. Recheck
      // the exact authenticated channel and selected transport before send.
      videoPeer:(id,path)=>{
        const link=path&&net?.standby.get(id)?.dc===path?net.standby.get(id):net?.links.get(id);
        const usable=()=>{
          if(!link||!me||prefs.relayOnly||routes?.mode==='turn'||!anyone(id)||book.contacts[id]?.state!=='friend'||
             path&&link.dc!==path||link.dc.readyState!=='open'||net?.links.get(id)!==link&&net?.standby.get(id)!==link)return false;
          try{
            const pair=link.pc.sctp.transport.iceTransport.getSelectedCandidatePair();
            return [pair.local,pair.remote].every(candidate=>['host','srflx','prflx'].includes(candidate.type));
          }catch{return false;}
        };
        if(usable())return {path:link.dc,send:body=>usable()&&link.send({op:'chat',body})};
      },
      chatPath:(id,body)=>{
        if(!me||!anyone(id))return;
        if(body.a===''&&!body.file&&['message','receipt'].includes(body.kind)){
          const route=personalText(id);
          if(route)return route;
          if(!integrated&&direct(id))return mesh;
        }
        return net?.links.get(id)?.dc;
      },
      chatWatch:watchText,
      chatBatch:(id,path)=>{
        const link=net?.links.get(id);
        if(!me||!anyone(id)||direct(id)||!link?.feedback||link.dc!==path||!integrated||
           routes?.mode!=='auto'||prefs.relayOnly||book.contacts[id]?.state!=='friend'||personalText(id))return;
        return body=>link===net?.links.get(id)&&!personalText(id)&&link.send({op:'chat',body});
      },
      chatParallel:id=>!!me&&anyone(id)&&!!net?.links.get(id)?.feedback,
      chatDelay:blocked=>{if(net)net.quality[blocked?'blocked':'retried']++;},
      // Only the authenticated profile channel can issue a push capability.
      pushRoute:(id,data,slot)=>!!me&&anyone(id)&&(slot===undefined?net?.send(id,{...data,op:'pushRoute'}):
        net?.link(id,slot)?.send({...data,op:'pushRoute'})),
      pushPeer:(id,slot)=>!!me&&anyone(id)&&!!net?.link(id,slot),
      retryFriend:id=>!!(me&&anyone(id)&&!direct(id)&&net?.retryFriend(id)),
      pushWatch:id=>me&&anyone(id)?net?.watchWake(id):undefined,
      wakeFriends:id=>!!(window.FrameWeb&&me&&(!id||anyone(id))&&net?.resumeWeb(true,id)),
      pushConnect:id=>!!(me&&anyone(id)&&net?.dial(id,true)),
      pushPresence:id=>{if(me&&anyone(id)&&net?.links.has(id))sendPresence(id);},
      secret:async()=>{
        if(!book||!me)throw Error('No profile');
        if(!book.chatSecret){
          book.chatSecret=to64(crypto.getRandomValues(new Uint8Array(32)));
          try{await save();}catch(e){delete book.chatSecret;throw e;}
        }
        return decode(book.chatSecret);
      },
      log:()=>book?.callLog||[],
      saveLog:(()=>{
        // save() commits in order, but several calls may already be visible
        // in memory. Only restore the last durable snapshot on a failure.
        let batch;
        return async items=>{
          if(!book||signingOut)return false;
          const profile=book,next=items.slice(0,100);
          if(!batch||batch.latest!==profile.callLog)batch={saved:profile.callLog};
          const state=batch;
          profile.callLog=state.latest=next;
          try{
            await save();state.saved=next;
            return profile===book&&!signingOut;
          }catch{
            if(profile.callLog===next)profile.callLog=state.saved;
            return false;
          }finally{if(batch===state&&state.latest===next)batch=null;}
        };
      })(),
      preferences:()=>book?.appearance||{},
      savePreferences:values=>{
        if(!book||signingOut)return false;
        book.appearance=values;
        return save().then(()=>true,()=>false);
      },
      chooseCallShare,
      canSelectLink,
      chooseLinkShare:key=>{
        if(linkSelection)return selectedLink(key);
        if(!key||typeof key!=='string'||phase!=='idle'||!canSelectLink())return false;
        linkSelection={key,previous:$('target').value};
        destinations('link');return selectedLink(key);
      },
      chooseShare:(key,title,ids,chatAddress)=>{
        if(!me||callTarget||prepared||restoring||watching||grant||typeof key!=='string'||!Array.isArray(ids))return false;
        if(room)return room.id==='personal'&&room.roomKey===key;
        const selected=[...new Set(ids.filter(id=>valid(id)&&anyone(id)))];
        if(!selected.length)return false;
        selectedFriends=selected;
        shareDestination={id:'personal',roomKey:key,chatAddress,name:clean(title,32)||'Личный показ',theme:'sunset',open:false};
        destinations('personal');return true;
      },
      invite:invitation,withdraw,decline:declineShare,join:id=>join(id),leave:closeViewer,
      exclude:kick,cancel:()=>{if(grant)cancelGrant(grant.token);},
      openSite:value=>{
        try{
          const url=new URL(value);
          if(url.protocol!=='https:'||url.username||url.password||url.origin===location.origin||
             /^(localhost|127\.|\[::1\])/.test(url.hostname))return false;
          window.open(url.href,'_blank','noopener,noreferrer');return true;
        }catch{return false;}
      }
    };
  }
  async function mountSurface(){
    if(!window.createFrameLumo)return;
    const prev=surface;surface=null;
    await prev?.destroy();
    try{
      surface=await window.createFrameLumo(surfaceApi());
      // Only the mounted surface can confirm restored group memberships.
      surface?.groupStart?.();
    }
    catch(error){
      console.error('FrameRoom UI',error);
      document.getElementById('frameLumo')?.remove();
      document.body.removeAttribute('data-lumo');
      $('app').inert=false;
      flash('Не удалось загрузить чаты','Открыта панель трансляций. Перезапустите FrameRoom.');
    }
  }
  async function open(name,face,avatar,installed=null){
    if(loading||me)return;
    loading=true;$('createUser').disabled=true;show('signupError',false);
    try{
      const p=installed||await profile(name,Number.isInteger(face)&&face>=0&&face<16?face:name?desk.profileFace():undefined,
        validAvatar(avatar)?avatar:undefined);
      if(window.frameRoomPwa)waitingPhone=await hasWaitingPhone();
      if(!p){await mountSurface();return;}
      me=p.identity;book=p.book;
      if(desktopCards&&book.alerts===undefined)book.alerts=true;
      try{sessionStorage.removeItem('fr-session-replaced');}catch{}
      if(book.restorePrivacy){
        prefs={privateOnly:true,relayOnly:prefs.relayOnly||book.restorePrivacy.relayOnly!==false};
        try{
          localStorage.setItem(preferenceKey,JSON.stringify(prefs));
          delete book.restorePrivacy;
        }catch{flash('Не удалось сохранить настройки доступа','Защита действует для этого запуска.');}
      }
      for(const p of [book,...Object.values(book.contacts)])if(p.avatar&&!validAvatar(p.avatar))delete p.avatar;
      if(!validArt(book.profileArt)||book.profileArt.motion&&!book.avatar)delete book.profileArt;
      for(const [id,contact] of entries()){
        if(contact.meshResume!==undefined&&(!valid(id)||id===me.id||contact.state!=='friend'||!integrated&&contact.mesh!==true||!resumeEntry(contact.meshResume)))
          delete contact.meshResume;
      }
      devices=standalone||accountPhone?null:createLinkedDevices({book,save,pin:()=>!!me.pinSalt,relay:()=>prefs.relayOnly,
        check:async pin=>{requireIdle();await verifyProfilePin(pin);requireIdle();},
        presence:setPresence,desktop:()=>surface?.companion});
      voice=setupVoice();
      await mountSurface();
      if(surface)devices?.listen();
      startAccount();
      connectFriends();
      destinations(busy()?'link':book.rooms.find(r=>!r.voice)?.id||'link');
      navigate(screen);opts.render();
      if(name)desk.notifyCreated();
      // Older Windows profiles stored false for both the old default and a
      // deliberate opt-out. Don't turn on a disabled profile without a click.
      if(desktopCards&&!book.alerts&&!book.desktopAlertsChosen&&myPresence()!=='dnd'&&!name){
        const previous=book;
        book.desktopAlertsChosen=true;save();
        flash('Уведомления на этом ПК выключены','Показывать звонки и сообщения при сворачивании FrameRoom?','Включить',()=>{
          if(previous===book)desktopAlerts(true);
        });
      }
    }catch{
      put('signupError','Не удалось открыть локальный профиль. Проверьте доступ к папке данных FrameRoom и перезапустите приложение.');
      show('signupError',true);
    }finally{
      // The messenger now owns the viewport, or its fallback is ready.
      document.body.removeAttribute('data-fr-starting');
      loading=false;$('createUser').disabled=false;opts.render();safety.refresh();
    }
  }
  $('makeUser').onsubmit=e=>{e.preventDefault();const n=clean($('nick').value,24);if(n)open(n);};
  $('addForm').onsubmit=e=>{e.preventDefault();request($('friendCode').value);};
  $('myCode').onclick=async()=>{
    try{await navigator.clipboard.writeText(formatCode(me.id));flash('Код скопирован','Отправьте его только тому, кого хотите добавить.');}
    catch{if(room){flash('Браузер не разрешил копирование кода');return;}const r=document.createRange();r.selectNodeContents($('codeText'));getSelection().removeAllRanges();getSelection().addRange(r);flash('Скопируйте выделенное сочетанием Ctrl + C');}
  };

  $('cancelName').onclick=()=>$('profileBox').close();
  $('renameForm').onsubmit=e=>{
    e.preventDefault();const n=clean($('editName').value,24);if(!n)return;
    const face=desk.profileFace();
    if(face!==(book.face??3)&&book.avatar){delete book.avatar;clearMotion();avatarVersion++;}
    book.name=n;book.face=face;$('profileBox').close();profileEdited();
  };
  function showCaller(){
    return !me?.pinSalt&&(book?.phoneCaller??(book?.phonePreview!==false))===true;
  }
  async function enablePhoneAlerts(){
    if(!window.frameRoomAndroid||!book||!me)return false;
    const current=book,ok=await window.FrameAndroid?.requestAlerts?.();
    if(book!==current||!me||ok!==true)return false;
    current.phoneAlerts=true;contacts();return true;
  }
  $('notifyMe').onclick=async()=>{
    closeMenu();if(!me){$('meBtn').click();return;}
    if(window.frameRoomAndroid){
      const current=book;
      if(phoneAlertsOn()){
        current.phoneAlerts=false;window.FrameAndroid?.privateNotice?.('clear');contacts();
        flash('Личные уведомления выключены');return;
      }
      const on=await enablePhoneAlerts();
      if(book!==current||!me)return;
      flash(on?'Личные уведомления включены':'Уведомления остаются в приложении',
        on?'Пока FrameRoom подключён, Android сообщит о личном сообщении или звонке.':'Для уведомлений нужно разрешение Android.');
      return;
    }
    if(desktopCards){
      if(desktopAlerts(!book.alerts))flash(book.alerts?'Уведомления на компьютере включены':'Уведомления на компьютере выключены');
      return;
    }
    if(!('Notification'in window)){flash('Доступны уведомления внутри приложения');return;}
    if(book.alerts&&Notification.permission==='granted'){book.alerts=false;clearChannelNotice();contacts();flash('Системные уведомления выключены');return;}
    const grant=await Notification.requestPermission().catch(()=>null);
    book.alerts=grant==='granted';contacts();
    flash(book.alerts?'Уведомления включены':'Уведомления остаются в приложении',book.alerts?'Не закрывайте панель, её можно свернуть.':'Для системных уведомлений нужно разрешение браузера.');
  };

  $('access').onchange=()=>{
    const channel=$('roomMode').value==='voice';
    show('voiceRoomNote',channel);
    put('roomHint',$('access').value==='open'?(channel?'Пока вы в канале, к вам смогут подключиться друзья.':
      'При запуске эфира комнату увидят все ваши друзья.'):'Комната будет видна только тем, кому вы отправите приглашение.');
  };
  $('roomForm').onsubmit=saveRoom;
  $('cancelRoom').onclick=()=>$('editRoom').close();
  $('confirmNo').onclick=()=>$('confirmSocial').close();
  $('dismissFlash').onclick=()=>{
    if(restoring?.cancel===$('flashAction').onclick)cancelRestore();
    show('flash',false);
  };


  function glyph(p,name){
    const v=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const u=document.createElementNS(v.namespaceURI,'use');
    u.setAttribute('href','#'+name);v.append(u);p.append(v);return v;
  }
  function closeMenu(){
    $('inbox').hidden=true;$('bell').setAttribute('aria-expanded','false');
  }
  function inboxUI(){
    const list=$('inboxItems');list.replaceChildren();
    const add=(title,note,go)=>{
      const b=button(list,'',()=>{closeMenu();go();},'inboxItem');
      const c=el(b,'span','avatar',Array.from(title)[0]?.toUpperCase());
      const lines=el(b,'span','inboxLines');el(lines,'b','',title);el(lines,'small','',note);glyph(b,'arrow');
    };
    for(const [id,r] of entries())if(r.state==='incoming')add(r.name,'Заявка в друзья',desk.requests);
    for(const [id,a] of available)if(a.invite)add(book.contacts[id].name,'Приглашает в «'+a.name+'»',()=>navigate('rooms'));
    show('bellDot',list.childElementCount>0);
    if(!list.childElementCount){
      const div=el(list,'div','zeroInbox');glyph(div,'bellIcon');el(div,'b','','Пока всё прочитано');
      el(div,'p','','Здесь появятся заявки и приглашения.');
    }
    put('notifyMe',me?(book.alerts&&(desktopCards||window.Notification?.permission==='granted')?'Отключить уведомления Windows':'Включить уведомления Windows'):'Создать профиль');
  }
  function showInbox(){
    if(!$('inbox').hidden){closeMenu();return;}
    inboxUI();show('inbox',true);$('bell').setAttribute('aria-expanded','true');
  }
  $('bell').onclick=showInbox;
  $('closeInbox').onclick=closeMenu;
  document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('#inbox,#bell'))closeMenu();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu();});
  function state(){
    const people=entries().filter(([,r])=>['friend','incoming','sent'].includes(r.state)).map(([id,r])=>({
      id,name:r.name||'Профиль '+short(id),state:r.state,face:r.face??(parseInt(id.slice(0,2),16)%16),
      reachable:online(id),online:presenceOf(id)!=='offline',presence:presenceOf(id),
      mesh:direct(id)?meshLink(id).state().phase:undefined,
      offer:available.has(id)&&!available.get(id).voiceSid,admitted:admissions.has(id)||returns.has(id),watching:viewingFriends.has(id),
      invited:invited.has(id)&&!invited.get(id).entered,excluded:excluded.has(id)
    })).sort((a,b)=>Number(b.online)-Number(a.online)||a.name.localeCompare(b.name,'ru'));
    return {voice:voice?.state()||{active:false,channels:[]},me:me?{id:me.id,name:book.name,face:book.face??3,presence:myPresence()}:null,people,rooms:book?.rooms||[],
      discovery,phoneCaller:showCaller(),phoneLock:!me?.pinSalt&&book?.phonePreview!==false&&
        ['sender','text'].includes(book?.phoneLock)?book.phoneLock:'hidden',phoneChannels:book?.phoneChannels!==false,phonePreview:!me?.pinSalt&&book?.phonePreview!==false,
      newPhoneAlerts:book?.phoneAlerts===undefined,phoneQuick:book?.phoneQuick!==false,phoneShares:book?.phoneShares!==false,
      roomKey:room?.roomKey,alerts:window.frameRoomAndroid?phoneAlertsOn():!!book?.alerts,voiceSid:room?.voiceSid,
      callOffers:[...available].filter(([id,a])=>a.voiceSid&&voice?.member(a.voiceSid,id)).map(([id,a])=>({...a,id})),
      callViewers:room?.voiceSid?[...admissions.keys()].filter(id=>voice?.member(room.voiceSid,id))
        .map(id=>({...voice.profile(id),id,watching:viewingFriends.has(id),admitted:true})):[],
      offers:[...available].filter(([,a])=>!a.voiceSid).map(([id,a])=>({...a,id})),selected:target(),title:room?.name||'Показ по ссылке',
      room:room?.id,kind:opts.kind(),count,phase,paused:isPaused,screen,grant:grant?.id,online:enabled||!!net?.links.size||meshPhase==='online'||!!routes&&friends().some(([id])=>routes.online(id)),
      watchingHost:watching?.voiceSid?voice?.profile(watching.id):null,
      watchingCount:watching?available.get(watching.id)?.count:0,
      host:watching?.id,watching:!!watching,watchingTitle:watching?available.get(watching.id)?.name||'Просмотр':'',
      private:prefs.privateOnly,relay:prefs.relayOnly};
  }
  const desk=window.createDesk({
    call:id=>voice?.open(id),voiceSettings:()=>voice?.settings(),
    voiceRoom:id=>voice?.room(book.rooms.find(r=>r.id===id)),voiceJoin:id=>voice?.join(id),
    state,selection:()=>selectedFriends,choose:(id,ids)=>{
      if(callTarget)return;
      if(prepared||restoring)cancelRestore();
      shareDestination=null;selectedFriends=ids.filter(anyone);destinations(id);
    },
    configure:opts.configure,phoneReady:opts.phoneReady,render:opts.render,copy:opts.copy,flash,navigate,leave:closeViewer,
    edit:id=>roomEditor(book.rooms.find(r=>r.id===id)),manage:()=>safety.show('audience'),
    invite:invitation,join,accept,reject,remove,withdraw,
    cancel:()=>{if(restoring)cancelRestore();if(grant)cancelGrant(grant.token);show('flash',false);},
    decline:declineShare
  });
  destinations();draw();

  window.addEventListener('pagehide',()=>{account?.close();devices?.close();surface?.destroy();surface=null;voice?.destroy();voice=null;net?.close();window.hideRoomPlayer?.();});
  const initialProfile=open();
  return {
    updateSnapshot,interruptUpdate,restoreUpdate,cancelRestore,
    preparingUpdate:session=>!!prepared&&prepared.session===session&&sameDestination(prepared,target()),
    selected:target,selectedLink,inCall:()=>!!callTarget,sameCallViewer,
    sharePhone:desk.sharePhone,
    shareReceiver:desk.shareReceiver,
    flash,invite:()=>callTarget?voice?.show():desk.invitePeople(),
    live:(choice,publisher,fast)=>{
      if(!choice)return;
      if(choice.voiceSid&&(choice!==callTarget||voice?.scope()?.sid!==choice.voiceSid))throw Error('Call ended');
      const s=prepared;
      if(s&&(!sameDestination(s,choice)||!sameMode(s,publisher)))throw Error('Room changed during update');
      prepared=null;
      room={...choice,publisher,fast,session:s?.session||random(16)};
      excluded.clear();invited.clear();lastAd='';
      if(s){
        for(const id of s.excluded)excluded.add(id);
        for(const id of s.invited)invited.set(id,{nonce:random(16),time:Date.now(),entered:s.admitted.includes(id)});
        for(const id of s.admitted)reserve(id,s.expires);
      }else if(room.id==='personal')for(const id of selectedFriends){
        if(anyone(id))invited.set(id,{nonce:random(16),time:Date.now()});
      }
      if(!room.voiceSid)broadcast();
      draw();
    },
    end:()=>{
      shareDestination=null;
      if(linkSelection){
        const {previous}=linkSelection;
        linkSelection=null;destinations(previous);
      }
      const fromCall=!!callTarget;
      if(fromCall){
        if(room?.voiceSid)for(const id of screenAudience)sendMedia(id,room.voiceSid,{op:'room',room:null});
        callTarget=null;screenAudience.clear();destinations(previousTarget);
        if(!room&&!surface&&voice?.scope())queueMicrotask(()=>voice?.show());
      }
      screen='cast';
      cancelRestore();
      for(const id of returns.keys())clearReturn(id);
      for(const n of [...anonymous])linkEvent(n,false);
      if(!room)return;
      for(const id of admissions.keys())record('Зритель отключён',who(id));
      admissions.clear();excluded.clear();
      room=null;invited.clear();viewingFriends.clear();broadcast();lastAd='';show('flash',false);draw();

    },
    viewerEvent,linkEvent,allowStart,
    relay:()=>prefs.relayOnly,
    private:()=>prefs.privateOnly,
    viewerName:id=>room&&admissions.has(id)?who(id):null,
    manage:()=>safety.show('audience'),
    update:(state,viewers,hold)=>{
      const changed=phase!==state||count!==viewers||isPaused!==hold;
      if(state==='live'&&phase==='starting')screen='live';
      if(state==='idle'&&screen==='live')screen='cast';
      phase=state;count=viewers;isPaused=hold;syncPosters();
      FrameRelaySettings.setBusy(!!watching||!!grant||['starting','live','paused'].includes(phase));
      $('target').disabled=busy()||loading;
      $('playerInfo').hidden=prefs.privateOnly;
      safety.refresh();
      if(changed){desk.render();voice?.refresh();surface?.update();}
      if(room){
        const ad=room.session+':'+viewers+':'+hold+':'+opts.kind();
        if(ad!==lastAd){lastAd=ad;broadcast();draw();}
      }
    },
    talking:()=>!!voice?.busy(),
    viewing:()=>!!watching,
    joining:()=>!!grant||!!restoring||!!prepared||saving>0||changingKey||loading,
    notifyUpdate:(version,openUpdates)=>{
      if(!$('flash').hidden)return false;
      flash('Доступна FrameRoom '+version,'Можно обновиться с сохранением профиля.','Обновления',openUpdates,true);
      return true;
    },
    active:()=>!!room
  };
};
})();
