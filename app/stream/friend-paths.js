// Friend authorisation is carried exclusively by the signed profile channel.
// No user-entered invitation, device credential, or session key goes to signalling.
(()=>{
 'use strict';
 const modes={auto:'Автоматически',udp:'Прямой Mesh · UDP',rtc:'WebRTC',turn:'Только TURN'};
 const pref='frameroom.friend.transport.1';
 const chosen=()=>{try{const v=localStorage.getItem(pref);return Object.hasOwn(modes,v)?v:'auto';}catch{return 'turn';}};
 const mode=privacy=>privacy?'turn':chosen();
 function choose(value,privacy){
  if(!Object.hasOwn(modes,value)||privacy&&value!=='turn')return false;
  try{localStorage.setItem(pref,value);return true;}catch{return false;}
 }
 function create(o){
  const {random,valid,archives,credential}=createFrameProfiles();
  const me=o.identity.id,phone=o.platform==='android',links=new Map(),pending=new Map(),partners=new Map();
  const policy=mode(o.privacy),rtcOnly=policy==='rtc'||policy==='turn';
  let closed=false,native='',info,queue=Promise.resolve();
  const friend=id=>!closed&&valid(id)&&id!==me&&o.book()?.contacts[id]?.state==='friend';
  const record=id=>friend(id)?o.book().contacts[id]:null;
  const validSecret=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
  const usable=list=>{try{FrameMeet.destinations(list);return true;}catch{return false;}};
  function saved(id){
   const value=record(id)?.meshResume;
   if(!value||!validSecret(value.secret)||!usable(value.list)||!Number.isSafeInteger(value.at)||value.at<=0)return null;
   return {id,secret:value.secret,list:value.list,at:value.at};
  }
  const current=id=>links.get(id)?.api;
  const online=id=>current(id)?.state().phase==='online';
  // A resumed route can be ready before profile discovery. Exchange the
  // public status on the authenticated personal path as well, never infer
  // availability from a live socket (invisible must still appear offline).
  const presence=id=>online(id)?links.get(id)?.presence:undefined;
  const nativePortrait=id=>!!(o.portraits&&!rtcOnly&&friend(id)&&!remotePhone(id)&&!o.paused?.()&&current(id)?.portraitReady?.());
  function portrait(id){
   const item=links.get(id);
   if(item?.hd&&item.live&&nativePortrait(id))return item.token;
  }
  function sendPortrait(id,data,token){
   return !!token&&portrait(id)===token&&current(id).sendPortrait(data);
  }
  function announce(id){
   if(!friend(id)||!online(id))return;
   const item=links.get(id);
   if(!nativePortrait(id))delete item.token;
   else item.token??=Object.freeze({mesh:true});
   current(id).send({op:'presence',presence:o.presence?.()||'online',hd:item.token?1:undefined});
  }
  // Mesh can reconnect before discovery restores a WebRTC data channel.
  // The thumbnail and banner fit one 24 KiB record. The optional strip
  // fits another. Never forward a ticket, a path grant or an arbitrary op.
  function sendProfile(id){
   if(!friend(id)||!online(id)||remotePhone(id))return;
   const card=o.profile?.(id);
   if(!card)return;
   const link=current(id),art=card.art;
   if(!art?.motion)return link.send({op:'friendCard',...card});
   const token=random(16);
   if(!link.send({op:'friendFrames',token,motion:art.motion,ms:art.ms}))return false;
   return link.send({op:'friendCard',...card,token,art:{banner:art.banner,effect:art.effect,motion:'',ms:0}});
  }
  const inCall=()=>[...links.keys()].find(id=>current(id)?.state().call!=='idle');
  const remotePhone=id=>record(id)?.handset===true;
  const clean=id=>{
   partners.delete(id);pending.delete(id);
   const item=links.get(id);links.delete(id);
   if(native===id)native='';
   item?.api?.close();
  };
  function ensure(id){
   const entry=saved(id);
   if(!entry||!info||info.meetVersion!==1||links.size>=5||links.has(id)||o.paused?.())return;
   const web=rtcOnly||!!native;
   if(policy==='udp'&&web)return;
   const item={};
   if(!web)native=id;
   links.set(id,item);
   const allowed=target=>id===target&&links.get(id)===item&&saved(id)?.secret===entry.secret;
   const state=()=>item.api?.state();
   const book=o.book();
   const release=()=>{
    if(links.get(id)!==item)return;
    if(native===id)native='';
    links.delete(id);o.change(id);
   };
   try{
    item.api=FrameConnect.open({
     platform:o.platform,identity:credential(o.identity),name:book.name,face:book.face,verifier:archives.verifier,
     automatic:true,friendSession:true,rtcOnly:web,udpOnly:policy==='udp',relayOnly:policy==='turn',
     recovery:{
      all:()=>allowed(id)?[saved(id)]:[],
      async save(target,value){
       if(!allowed(target)||value?.secret!==entry.secret||!usable(value.list))throw Error('Revoked friend');
       if(!rtcOnly&&value.list!==saved(id).list)await o.save(id,value,remotePhone(id));
      }
     },
     allowed,canCall:ongoing=>allowed(id)&&(!inCall()||inCall()===id)&&o.canCall(ongoing),
     packet:(from,m)=>{
      if(!allowed(from))return;
      if(m?.op==='presence'){
       if(!['online','away','dnd','offline'].includes(m.presence))return;
       const hd=m.hd===1&&m.presence!=='offline';
       if(m.presence===item.presence&&item.hd===hd)return;
       if(!hd&&item.hd&&item.token)item.token=Object.freeze({mesh:true});
       item.hd=hd;item.presence=m.presence;o.change(id);
      }else if(m?.op==='portraitHD'){
       const token=portrait(id);
       if(token)o.portraits.receive(id,token,m.data);
      }else if(m?.op==='friendFrames'&&o.card){
       if(valid(m.token)&&typeof m.motion==='string'&&m.motion.length<=23552&&Number.isInteger(m.ms))
        item.frames={token:m.token,motion:m.motion,ms:m.ms};
      }else if(m?.op==='friendCard'&&o.card){
       const frames=item.frames;delete item.frames;
       if(m.token!==undefined){
        if(!frames||m.token!==frames.token||!m.art)return;
        m.art={...m.art,motion:frames.motion,ms:frames.ms};
       }
       o.card(id,m);
      }else if(m?.op==='chat'||m?.op==='remove')o.packet(id,m);
     },
     onState:s=>{
      if(!allowed(id)||s.peer?.id!==id)return;
      if(s.phase==='online'&&!item.live){item.live=true;announce(id);sendProfile(id);}
      if(!phone&&s.webRTC&&s.phase==='online'&&native===id)native='';
      o.change(id);
     },
     onClose:release
    });
    if(!item.api)return release();
    item.api.observe(()=>{
     if(!allowed(id)||state()?.phase==='online')return;
     item.live=false;delete item.presence;delete item.frames;delete item.token;delete item.hd;o.change(id);
    });
   }catch{release();}
  }
  // Discovery has one fixed native port. A second concurrent friend can
  // use a WebRTC-only session without winning or cancelling that socket.
  function restore(){
   if(closed||!info||o.paused?.())return;
   const ids=Object.keys(o.book().contacts).filter(id=>saved(id));
   ids.sort((a,b)=>Number(!!partners.get(b))-Number(!!partners.get(a))||saved(b).at-saved(a).at);
   for(const id of ids)ensure(id);
  }
  function hello(id){
   if(!friend(id)||o.paused?.())return;
   if(!info){pending.set(id,true);return;}
   const list=rtcOnly?'':info.resumeList||'';
   if(!usable(list))return;
   // Only the lower identity issues a random grant. A peer running an
   // earlier version never receives one or changes contact type.
   let secret='';
   if(me<id&&partners.has(id))secret=saved(id)?.secret||partners.get(id).grant||'';
   o.signal(id,{op:'friendRoute',v:1,phone:phone&&!o.fullMedia,list,secret});
  }
  async function negotiate(id,msg){
   if(!friend(id)||o.paused?.()||msg?.v!==1||typeof msg.phone!=='boolean'||!usable(msg.list)||
      msg.secret!==''&&(!validSecret(msg.secret)||me<id))return;
   const old=saved(id),issued=partners.get(id)?.grant;
   const secret=me<id?old?.secret||issued||random(32):msg.secret;
   const first=!partners.has(id);
   partners.set(id,{grant:secret});
   if(secret){
    const list=rtcOnly?'':msg.list;
    if(!old||secret!==old.secret||old.list!==list||record(id)?.handset!==msg.phone||Date.now()-old.at>86400000){
     await o.save(id,{secret,list,at:Date.now()},msg.phone);
     if(!friend(id)||saved(id)?.secret!==secret)return;
     if(old&&old.secret!==secret)clean(id);
    }
    ensure(id);
   }
   if(first||me<id&&!issued)hello(id);
   o.change(id);
  }
  function receive(id,msg){
   if(!friend(id))return;
   queue=queue.then(()=>negotiate(id,msg)).catch(()=>o.error?.('Не удалось сохранить настройки связи.'));
  }
  const unwatch=FrameConnect.network(e=>{
   if(closed)return;
   const changed=info&&info.resumeList!==e.resumeList;
   info=e;
   for(const id of pending.keys())hello(id);
   pending.clear();
   if(changed)for(const id of partners.keys())hello(id);
   queueMicrotask(restore);
  });
  function start(){
   const bridge=phone?window.MeshAndroid:window.chrome.webview;
   bridge.postMessage(JSON.stringify({op:'roomInit',sid:''}));
  }
  function close(){
   closed=true;unwatch();
   for(const id of [...links.keys()])clean(id);
   partners.clear();pending.clear();
  }
  return {start,close,receive,hello,forget:clean,restore,ensure,online,current,inCall,remotePhone,presence,announce,sendProfile,portrait,sendPortrait,
   known:id=>!!saved(id),mode:policy,
   test(){
    restore();
    for(const [id,item] of links){
     if(!friend(id))continue;
     if(online(id))item.api.testLink();else item.api?.wake(id);
    }
   },
   report:()=>[...links].filter(([id])=>friend(id)).map(([id,item])=>{
    const s=item.api?.state(),rtt=item.api?.stats().rtt;
    return {name:record(id).name,route:s?.phase==='online'?s.route:policy==='udp'?'Ожидаем прямой UDP':'Поиск соединения',
     test:item.api?.testResult()||'',rtt:rtt||0};
   })};
 }
 window.FrameFriendPaths=Object.freeze({create,mode,choose,modes:Object.freeze(modes)});
})();
