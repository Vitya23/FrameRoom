// Friends use a separate, data-only WebRTC connection. No media or credentials in room advertisements.
(()=>{
'use strict';
const random=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,'0')).join('');
const to64=buf=>btoa(String.fromCharCode(...new Uint8Array(buf)));
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const encoder=new TextEncoder();
const EC={name:'ECDSA',namedCurve:'P-256'},signature={name:'ECDSA',hash:'SHA-256'};
const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)).slice(0,16),x=>x.toString(16).padStart(2,'0')).join('');
const clean=(value,n=25)=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,n):'';
const valid=x=>typeof x==='string'&&/^[0-9a-f]{32}$/.test(x);
const keyOf=id=>'circle-v4-'+id;
const streamCode=id=>'pf4'+id;
const tag='screen-friends-v4';
function database(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('screen-friends-4',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('identity');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
// Store names, contacts and room settings as one authenticated record.
// Only public identity data and non-exportable CryptoKeys sit outside the envelope.
const storeProfile=(db,value,create)=>new Promise((resolve,reject)=>{
  const tx=db.transaction('identity','readwrite');
  const table=tx.objectStore('identity');
  if(create)table.add(value,'self');
  else table.put(value,'self');
  tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
});
async function seal(identity,json){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(identity.id)},
    identity.storageKey,encoder.encode(json));
  // A PIN-derived key exists in memory only.
  // A non-key marker also prevents v1.0 from treating a locked record as a legacy profile.
  return {...identity,storageKey:identity.pinSalt?'locked':identity.storageKey,iv,data};
}
async function unseal(record){
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:encoder.encode(record.id)},
    record.storageKey,record.data);
  return JSON.parse(new TextDecoder().decode(plain));
}
async function saveProfile(identity,json){
  const record=await seal(identity,json);
  const db=await database();
  try{await storeProfile(db,record,false);}finally{db.close();}
}
async function profile(newName){
  const db=await database();
  const read=()=>new Promise((resolve,reject)=>{
    const req=db.transaction('identity','readonly').objectStore('identity').get('self');
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  try{
    const old=await read();
    if(!old&&!newName)return null;
    let identity,book;
    if(old?.pinSalt){
      const unlocked=await window.FrameSafety.unlock(old,unseal);
      book=unlocked.book;
      identity={id:old.id,pub:old.pub,key:old.key,storageKey:unlocked.storageKey,pinSalt:old.pinSalt};
    }else if(old?.storageKey){
      book=await unseal(old);
      identity={id:old.id,pub:old.pub,key:old.key,storageKey:old.storageKey};
    }else{
      if(old)identity={id:old.id,pub:old.pub,key:old.key};
      else{
        const keys=await crypto.subtle.generateKey(EC,false,['sign','verify']);
        const raw=await crypto.subtle.exportKey('raw',keys.publicKey);
        identity={id:await digest(raw),pub:to64(raw),key:keys.privateKey};
      }
      identity.storageKey=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      const legacy=old?localStorage.getItem(keyOf(old.id)):null;
      book=legacy?JSON.parse(legacy):{name:old?.name||newName,contacts:{},alerts:false,
        rooms:[{name:'Кинозал',id:random(10),open:false}]};
      if(!book?.contacts||!Array.isArray(book.rooms))throw new Error('Invalid profile');
      const json=JSON.stringify(book);
      await storeProfile(db,await seal(identity,json),!old);
      if(JSON.stringify(await unseal(await read()))!==json)throw new Error('Could not confirm migration');
    }
    // Remove only this identity's legacy record, after successful decryption.
    localStorage.removeItem(keyOf(identity.id));
    return {identity,book};
  }finally{db.close();}
}
class Network {
  constructor(me,book,hooks){
    this.me=me;this.book=book;this.cb=hooks;
    this.links=new Map();this.nextTry=new Map();
    this.online=false;this.connecting=false;this.destroyed=false;
    this.boot();this.timer=setInterval(()=>this.refresh(),4800);
  }
  close(){
    this.destroyed=true;clearInterval(this.timer);clearTimeout(this.retry);
    for(const link of [...this.links.values()])link.drop();
    const s=this.s;this.s=null;s?.disconnect().catch(()=>{});
    this.links.clear();
  }
  status(on){this.online=on;this.cb.status(on);}
  async boot(){
    if(this.destroyed||this.connecting)return;
    this.connecting=true;
    const old=this.s;this.s=null;
    for(const link of [...this.links.values()])link.drop();
    this.links.clear();this.nextTry.clear();this.status(false);
    if(old)old.disconnect().catch(()=>{});
    const s=this.s=new VDONinjaSDK({forceTURN:this.cb.relay,host:'wss://wss.vdo.ninja',salt:'vdo.ninja',debug:false});
    const on=(ev,fn)=>s.addEventListener(ev,e=>{if(s===this.s)fn(e.detail);});
    on('dataChannelOpen',d=>this.channel(s,d));
    on('connectionFailed',()=>{if(this.cb.relay)this.cb.failed();});
    on('reconnecting',()=>this.status(false));
    on('reconnected',()=>{this.status(true);this.refresh();});
    on('reconnectFailed',()=>this.restart());
    try{
      await s.connect();
      if(this.s!==s){s.disconnect().catch(()=>{});return;}
      await s.publish(new MediaStream(),{streamID:streamCode(this.me.id)});
      if(this.s!==s)return;
      this.status(true);this.refresh();
    }catch{if(this.s===s)this.restart();}
    finally{this.connecting=false;}
  }
  restart(){
    this.status(false);clearTimeout(this.retry);
    if(!this.destroyed)this.retry=setTimeout(()=>this.boot(),8000);
  }
  dial(id,immediate=false){
    if(!valid(id)||id===this.me.id||!this.online||this.links.has(id))return;
    const until=this.nextTry.get(id)||0;
    if(until>Date.now()&&!immediate)return;
    this.nextTry.set(id,Date.now()+27000+Math.random()*4200);
    this.s.view(streamCode(id),{audio:false,video:false,downloads:false}).catch(()=>{});
  }
  refresh(){
    if(this.destroyed)return;
    const now=Date.now();
    for(const [id,l] of this.links){
      if(l.dc.readyState!=='open'||now-l.at>95000){l.drop();continue;}
      if(now-l.lastBeat>18500){l.send({op:'heartbeat'});l.lastBeat=now;}
    }
    for(const [id,r] of Object.entries(this.book.contacts)){
      if(r.state==='blocked'||r.state==='declined')continue;
      if(!this.links.has(id)){
        if(r.state==='sent'||r.state==='friend'||r.state==='incoming')this.dial(id);
      }else if(r.state==='sent'&&now-(r.requestAt||0)>45000)this.cb.ready(id);
    }
  }
  send(id,payload){return this.links.get(id)?.send(payload)===true;}
  channel(s,d){
    const c=s.connections.get(d.uuid)?.[d.type],dc=c?.dataChannel,pc=c?.pc;
    if(!dc||!pc||dc.readyState!=='open')return;
    // Bind identity signatures to both DTLS certificates and fresh challenges.
    const fingerprint=desc=>desc?.sdp?.match(/a=fingerprint:sha-256 ([A-F0-9:]+)/i)?.[1]?.toLowerCase();
    const mine=fingerprint(pc.localDescription),theirs=fingerprint(pc.remoteDescription);
    if(!mine||!theirs||(this.cb.relay&&pc.getConfiguration().iceTransportPolicy!=='relay')){
      dc.close();pc.close();this.cb.alert();return;
    }
    const n=random(16),me=this.me;
    let peer='',nonce='',key=null,ok=false,dead=false;
    const emit=data=>{
      if(dead||dc.readyState!=='open'||dc.bufferedAmount>131072||s!==this.s)return false;
      try{dc.send(JSON.stringify({pipe:{[tag]:data}}));return true;}catch{return false;}
    };
    const drop=()=>{
      if(dead)return;dead=true;clearTimeout(deadline);
      if(peer&&this.links.get(peer)===l){
        this.links.delete(peer);this.nextTry.delete(peer);this.cb.gone(peer);
      }
      if(dc.readyState==='open')dc.close();
      if(pc.connectionState!=='closed')pc.close();
    };
    const l={dc,pc,at:Date.now(),lastBeat:Date.now(),send:p=>ok&&emit({t:'msg',p}),drop};
    const deadline=setTimeout(()=>{if(!ok)drop();},18000);
    const bytes=(...a)=>encoder.encode(JSON.stringify([tag,...a]));
    const process=async a=>{
      if(dead||s!==this.s||!a||typeof a!=='object')return;
      if(a.t==='hello'&&!peer){
        if(!valid(a.n)||typeof a.pub!=='string'||a.pub.length>115)return drop();
        const raw=decode(a.pub);
        peer=await digest(raw);nonce=a.n;
        if(peer===me.id||this.book.contacts[peer]?.state==='blocked')return drop();
        if(d.type==='viewer'&&d.streamID!==streamCode(peer))return drop();
        key=await crypto.subtle.importKey('raw',raw,EC,false,['verify']);
        const proof=await crypto.subtle.sign(signature,me.key,bytes(me.id,peer,n,nonce,mine,theirs));
        emit({t:'proof',sig:to64(proof)});
      }else if(a.t==='proof'&&peer&&key&&!ok){
        if(typeof a.sig!=='string'||a.sig.length>128||
           !await crypto.subtle.verify(signature,key,decode(a.sig),bytes(peer,me.id,nonce,n,theirs,mine))){this.cb.alert();return drop();}
        if(dead||s!==this.s)return;
        clearTimeout(deadline);ok=true;
        const prev=this.links.get(peer);
        const preferred=(peer>me.id?'viewer':'publisher')===d.type;
        if(prev&&prev.dc!==dc&&prev.dc.readyState==='open'&&!preferred){drop();return;}
        this.links.set(peer,l);
        if(prev&&prev.dc!==dc)prev.drop();
        this.nextTry.delete(peer);
        l.send({op:'hello'});this.cb.ready(peer);
      }else if(ok&&a.t==='msg'&&a.p&&this.links.get(peer)===l){
        l.at=Date.now();if(a.p.op!=='heartbeat')this.cb.receive(peer,a.p);
      }
    };
    let queue=Promise.resolve();
    dc.addEventListener('message',e=>{
      if(typeof e.data!=='string'||e.data.length>65536)return;
      try{
        const a=JSON.parse(e.data)?.pipe?.[tag];
        if(a)queue=queue.then(()=>process(a)).catch(drop);
      }catch{}
    });
    dc.addEventListener('close',drop,{once:true});
    emit({t:'hello',pub:me.pub,n});
  }
}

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
  let me=null,book=null,net=null,room=null,screen='cast',editID='',timer,loading=false,enabled=false,grant=null,watching=null;
  let phase='idle',count=0,isPaused=false,lastAd='';
  const available=new Map(),viewingFriends=new Set(),invited=new Map(),declined=new Set(),received=new Set();
  const entries=()=>book?Object.entries(book.contacts):[];
  const friends=()=>entries().filter(([,r])=>r.state==='friend');
  const online=id=>!!net?.links.has(id);
  let selectedFriends=[];
  const target=()=>room||($('target').value==='personal'&&selectedFriends.some(anyone)?
    {id:'personal',name:'Личный показ',theme:'sunset',open:false}:book?.rooms.find(r=>r.id===$('target').value)||null);
  const busy=()=>['starting','paused','live'].includes(phase);
  const send=(id,m)=>net?.send(id,m)===true;
  const anyone=(id)=>book.contacts[id]?.state==='friend';
  function flash(head,detail='',action='',fn=()=>{},notify=false){
    clearTimeout(timer);put('flashHead',head);put('flashText',detail);
    show('flashText',!!detail);show('flashAction',!!action);put('flashAction',action);
    $('flashAction').onclick=()=>{show('flash',false);fn();};
    const parent=document.activeElement?.closest('dialog[open]')||[...document.querySelectorAll('dialog[open]')].pop()||document.body;
    if($('flash').parentElement!==parent)parent.append($('flash'));
    show('flash',true);timer=setTimeout(()=>show('flash',false),action?17500:5100);
    if(notify&&book?.alerts&&'Notification' in window&&Notification.permission==='granted'&&
        (document.hidden||!document.hasFocus())){
      try{
        const n=new Notification(head,{body:detail,icon:'stream/icon.svg'});
          n.onclick=()=>{
            n.close();window.focus();
            if(['Обновления','Зрители','История'].includes(action))fn();
            else navigate(action==='Заявки'?'people':'rooms');
          };
        setTimeout(()=>n.close(),22000);
      }catch{}
    }
  }
  function confirmAction(title,body,fn){
    put('confirmTitle',title);put('confirmText',body);
    $('confirmYes').onclick=()=>{$('confirmSocial').close();fn();};
    $('confirmSocial').showModal();
  }
  let writes=Promise.resolve(),saving=0;
  function save(){
    const json=JSON.stringify(book);
    saving++;
    writes=writes.then(()=>saveProfile(me,json)).catch(()=>{
      flash('Не удалось сохранить изменения','Проверьте доступ к хранилищу браузера.');
    }).finally(()=>{saving--;});
  }
  const waiting=new Map(),admissions=new Map(),excluded=new Set(),anonymous=new Set();
  // A return reservation belongs to one authenticated friend in this live
  // session. It never contains the previous admission token or media keys.
  const returns=new Map(),restartWindow=75000;
  let restoring=null,prepared=null,interrupted=false,consumedUntil=0;
  const tempLog=[];
  let prefs={privateOnly:true,askFirst:true,relayOnly:false},lastWarning=0,changingKey=false;
  const preferenceKey='frameroom-privacy-1';
  try{
    const p=JSON.parse(localStorage.getItem(preferenceKey)||'{}');
    for(const k of Object.keys(prefs))if(typeof p[k]==='boolean')prefs[k]=p[k];
  }catch{prefs.relayOnly=true;}
  const canEdit=()=>!loading&&!watching&&!grant&&!restoring&&!prepared&&!changingKey&&phase==='idle'&&!opts.busy();
  const nameOf=id=>book?.contacts[id]?.name||'Профиль';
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
    for(const [id,v] of waiting)viewers.push({id,name:nameOf(id),token:v.token,pending:true,detail:'Запрашивает вход · '+short(id)});
    for(const [id] of admissions)viewers.push({id,name:nameOf(id),detail:(viewingFriends.has(id)?'В эфире':'Подключение')+' · '+short(id)+' · Подтверждён'});
    for(const [id] of returns)viewers.push({id,name:nameOf(id),detail:'Возвращается после обновления · '+short(id)});
    for(const n of anonymous)viewers.push({name:'Зритель '+n,detail:'По ссылке · Профиль не подтверждён'});
    return {viewers,requests:waiting.size,history:history(),count,relay:prefs.relayOnly,privateOnly:prefs.privateOnly,
      approve:prefs.askFirst,canEdit:canEdit(),profile:!!me,pin:!!me?.pinSalt,live:busy(),room:!!room,
      peoplePage:screen==='people',showStop:busy()||phase==='ready'};
  }
  function toggle(field,on){
    if(!canEdit()||!Object.hasOwn(prefs,field)){safety.refresh();return;}
    const next={...prefs,[field]:on};
    try{localStorage.setItem(preferenceKey,JSON.stringify(next));}
    catch{safety.refresh();put('safeHint','Не удалось сохранить режим. Проверьте хранилище браузера.');return;}
    prefs=next;
    if(field==='relayOnly'){
      if(me)connectFriends();
      record(on?'Только через TURN':'Прямое соединение разрешено');
    }
    if(field==='privateOnly')destinations();
    opts.render();draw();
  }
  async function lock(){
    if(!canEdit()||!me?.pinSalt)return;
    changingKey=true;
    net?.close();net=null;
    await writes;
    location.reload();
  }
  function editPin(){
    if(!canEdit()||!me)return;
    window.FrameSafety.editKey(me,async key=>{
      const sample=await seal(me,'{}');
      await unseal({...sample,storageKey:key});
    },async next=>{
      changingKey=true;
      const pending=writes.then(async()=>{
        await saveProfile(next,JSON.stringify(book));
        me=next;
      });
      writes=pending.catch(()=>{});
      try{await pending;}
      finally{changingKey=false;safety.refresh();}
    });
  }
  const safety=window.FrameSafety.createUI({
    snapshot,approve:decide,kick,stop:opts.stop,confirmStop:opts.confirmStop,toggle,lock,editPin,
    clear:()=>{history().length=0;if(me)save();safety.refresh();}
  });
  function connectFriends(){
    net?.close();net=null;available.clear();enabled=false;
    if(!me)return;
    net=new Network(me,book,{
      relay:prefs.relayOnly,
      status:on=>{enabled=on;if(!on)available.clear();draw();},
      alert:()=>warning('Профиль не прошёл проверку'),
      failed:()=>warning('Связь через TURN не установлена. Прямое соединение отключено.'),
      receive,ready:id=>{greet(id);draw();},
      gone:id=>{
        revoke(id,'lost');forget(id);draw();
      }
    });
  }
  function transport(id,session,token){
    const link=net?.links.get(id);
    if(!link)throw new Error('Offline');
    const config=link.pc.getConfiguration();
    if(prefs.relayOnly&&config.iceTransportPolicy!=='relay')throw new Error('TURN required');
    return {
      configuration:{iceServers:config.iceServers,iceTransportPolicy:prefs.relayOnly?'relay':'all'},
      relay:prefs.relayOnly,
      send:data=>send(id,{op:'signal',session,token,...data})
    };
  }
  function canEnter(id,session){
    return anyone(id)&&room&&room.session===session&&!excluded.has(id)&&
      (room.open||invited.has(id))&&online(id);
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
      send(id,{op:'result',session:m.session,token:m.token});
      flash('Другу нужно обновить FrameRoom',distributed?'Для этого режима нужна версия 1.4.7 или новее.':'Для входа в комнату нужна версия 1.1 или новее.');return;
    }
    const slot=returns.get(id);
    const returning=!!slot&&slot.session===m.session&&slot.expires>Date.now()&&
      m.resume===1&&m.returnCode===slot.nonce;
    if(interrupted||!canEnter(id,m.session)||waiting.has(id)||admissions.has(id)||
       (m.returnCode!==undefined&&!returning)){
      send(id,{op:'denied',session:m.session,token:m.token});
      warning('Посторонний или повторный запрос входа');return;
    }
    clearReturn(id);
    const item={session:m.session,token:m.token,upload:distributed?m.upload:0,resume:m.resume===1};
    waiting.set(id,item);
    if(returning||!prefs.askFirst){decide(id,m.token,true);return;}
    record('Запрос на вход',who(id));
    flash('Запрос на вход',who(id),'Зрители',()=>safety.show('audience'),true);
    draw();
    item.timer=setTimeout(()=>{
      if(waiting.get(id)===item)decide(id,item.token,false);
    },60000);
  }
  function decide(id,token,yes){
    const item=waiting.get(id);
    if(!item||token!==item.token)return;
    clearTimeout(item.timer);waiting.delete(id);
    if($('flashAction').textContent==='Зрители')show('flash',false);
    if(!yes||interrupted||!canEnter(id,item.session)){
      send(id,{op:'denied',session:item.session,token});
      record('Вход отклонён',who(id));draw();return;
    }
    const publisher=room.publisher;
    admissions.set(id,item);
    if(invited.has(id))invited.get(id).entered=true;
    record('Вход разрешён',who(id));
    try{
      if(!send(id,{op:'admit',session:item.session,token,fast:room.fast,paused:isPaused,distributed:!!publisher.distributed,directOnly:!!publisher.directOnly}))throw new Error('Offline');
      publisher.admit(id,transport(id,item.session,token),item.upload).catch(()=>{
        if(admissions.get(id)===item)revoke(id,'lost');
      });
    }catch{revoke(id,'lost');}
    draw();
  }
  function revoke(id,reason){
    const item=admissions.get(id)||waiting.get(id);
    if(!item)return;
    clearTimeout(item.timer);waiting.delete(id);admissions.delete(id);viewingFriends.delete(id);
    room?.publisher.drop(id,reason);
    if(reason!=='left'&&reason!=='update')send(id,{op:'closed',session:item.session,token:item.token,reason});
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
  function allowStart(){
    if(restoring?.saved.role==='viewer')cancelRestore();
    if(loading||changingKey||watching||grant||restoring||$('pinBox').open)return false;
    if(prepared&&!sameDestination(prepared,target()))return false;
    if(target())return true;
    if(!prefs.privateOnly&&$('target').value==='link')return true;
    if(!me)$('meBtn').click();else if($('target').value==='personal')flash('Выберите друзей для показа');else roomEditor();
    return false;
  }
  function contacts(){save();draw();}
  function navigate(tab){
    if(!['cast','rooms','people','channel','live'].includes(tab))return;
    closeMenu();screen=tab==='rooms'?'cast':tab;draw();
    for(const pane of document.querySelectorAll('.scroll:not([hidden])'))pane.scrollTop=0;
  }
  function destinations(next){
    const old=next??$('target').value;
    const list=$('target');list.replaceChildren();
    if(me)for(const item of book.rooms)list.add(new Option(item.name,item.id));
    if(selectedFriends.some(anyone))list.add(new Option('Личный показ','personal'));
    if(!prefs.privateOnly)list.add(new Option('По ссылке','link'));
    if(!list.options.length)list.add(new Option(me?'Нужна комната':'Только комнаты','profile'));

    list.value=old!=='create'&&[...list.options].some(x=>x.value===old)?old:list.options[0].value;

  }
  function advertise(id){
    if(!anyone(id))return;
    const allowed=room&&!excluded.has(id)&&(room.open||invited.has(id));
    const slot=returns.get(id);
    const a=allowed?{protocol:room.publisher.distributed?3:2,directOnly:!!room.publisher.directOnly,
      returnCode:slot&&slot.expires>Date.now()?slot.nonce:undefined,
      kind:opts.kind(),name:room.name,theme:room.theme,open:room.open,session:room.session,count,paused:isPaused,invite:invited.get(id)?.nonce||''}:null;
    send(id,{op:'room',room:a});
  }
  function broadcast(){for(const [id] of friends())advertise(id);}
  function greet(id){
    const r=book.contacts[id];if(!r)return;
    if(r.state==='sent'){
      r.requestAt=Date.now();send(id,{op:'request',name:book.name,face:book.face,ticket:r.ticket});
    }else if(r.state==='friend'){
      send(id,{op:'friend',name:book.name,face:book.face,ticket:r.ticket});advertise(id);

    }else if(r.state==='declined')send(id,{op:'reject',ticket:r.ticket});
  }
  function invitation(id){
    if(!room||!anyone(id)||excluded.has(id))return;
    const existing=invited.get(id);
    if(existing&&!existing.entered&&Date.now()-existing.time<4500)return;
    invited.set(id,{nonce:random(16),time:Date.now()});advertise(id);draw();
    if(online(id))flash('Приглашение отправлено',book.contacts[id].name+' · '+room.name);
    else flash('Приглашение ждёт подключения','Друг получит его, если откроет приложение до конца эфира.');
  }
  function withdraw(id){
    if(invited.get(id)?.entered)return;
    clearReturn(id);
    if(waiting.has(id))decide(id,waiting.get(id).token,false);
    invited.delete(id);advertise(id);draw();
  }
  function closeViewer(){
    grant=null;watching=null;
    window.hideRoomPlayer?.();draw();
  }
  // The updater transfers this once between local processes. All admission
  // tokens, invitation nonces, keys and transports are created afresh.
  function updateSnapshot(){
    if(!me||loading||changingKey||$('pinBox').open)return null;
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
      book.rooms.find(r=>r.id===s.target);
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
    if(!offer||!anyone(id)||!online(id)){flash('Эфир больше не доступен');return;}
    if(phase!=='idle'){flash('Завершите свой показ или предпросмотр','Так изображение плеера не попадёт в ваш эфир.');return;}
    if(watching||grant||prepared||opts.busy()||$('pinBox').open||changingKey||document.body.hasAttribute('data-updating'))return;
    if(!offer.secure){flash('Ведущему нужно обновить FrameRoom','Для входа нужна версия 1.1 или новее.');return;}
    if(offer.distributed){
      if(!FrameRelay.supported()){flash('Режим показа недоступен','Обновите Chrome или Edge.');return;}
      if(confirmedSession!==offer.session){
        FrameRelaySettings.confirmJoin({room:offer.name,host:book.contacts[id].name,hideIp:prefs.relayOnly,directOnly:offer.directOnly},
          amount=>{if(available.get(id)?.directOnly===offer.directOnly)join(id,offer.session,amount);});
        return;
      }
    }else upload=0;
    const token=random(16);
    grant={token,id,session:offer.session,distributed:offer.distributed,directOnly:offer.directOnly,upload,saved};
    if(!send(id,{op:'join',protocol:offer.distributed?3:2,session:offer.session,token,upload,
        resume:1,returnCode:saved?offer.returnCode:undefined})){
      grant=null;draw();return false;
    }
    draw();
    flash('Запрос отправлен','Ожидаем подтверждения ведущего.','Отменить',()=>cancelGrant(token));
    setTimeout(()=>{
      if(grant?.token===token){cancelGrant(token);flash('Ведущий не ответил','Попробуйте ещё раз.');}
    },saved?Math.min(65000,Math.max(0,saved.expires-Date.now())):65000);
    return true;
  }
  function cancelGrant(token){
    if(!grant||grant.token!==token)return;
    send(grant.id,{op:'leave',session:grant.session,token});
    grant=null;draw();
  }
  function joinResult(id,m){
    if(!grant||id!==grant.id||m.token!==grant.token||m.session!==grant.session)return;
    const ad=available.get(id),{distributed,directOnly,upload,saved}=grant;
    grant=null;show('flash',false);
    if(m.op!=='admit'||!ad?.secure||ad.session!==m.session||ad.distributed!==distributed||
        (m.distributed===true)!==distributed||ad.directOnly!==directOnly||(m.directOnly===true)!==directOnly||!anyone(id)||phase!=='idle'||
        (saved&&!currentUpdate(saved))||opts.busy()||document.body.hasAttribute('data-updating')||$('pinBox').open){
      if(m.op==='admit')send(id,{op:'leave',token:m.token,session:m.session});
      draw();flash('Вход не разрешён','Запрос отклонён, истёк или комната уже закрыта.');return;
    }
    const token=m.token,session=ad.session;
    try{
      const transportInfo=transport(id,session,token);
      const motion=$('priority60').checked||document.querySelector('input[name="videoMode"]:checked')?.value==='games';
      const receiver=distributed?new FrameRelay.Viewer(id,transportInfo,upload,directOnly,motion):new FrameMedia.Viewer(id,transportInfo,{fast:!!m.fast});
      watching={id,session,token,receiver};
      window.openRoomPlayer({receiver,fast:!!m.fast,paused:!!m.paused,playback:saved?.playback,title:ad.name+'  ·  '+book.contacts[id].name},
        msg=>{
          watching=null;send(id,{op:'leave',session,token});
          record('Просмотр завершён',who(id));draw();if(msg)flash(msg);
        },
        ()=>record('Вход в комнату',who(id)));
      draw();
    }catch{
      send(id,{op:'leave',session,token});closeViewer();flash('Не удалось подключить плеер');
    }
  }
  function closedByHost(id,m){
    if(grant?.id===id){joinResult(id,m);return;}
    if(watching?.id!==id||watching.token!==m.token||watching.session!==m.session)return;
    closeViewer();
    flash(m.reason==='kick'?'Ведущий отключил вас от эфира':m.reason==='capacity'?'Нет свободной отдачи. Нужен помощник или выше лимит у ведущего.':'Соединение закрыто');
  }
  function forget(id){
    available.delete(id);
    if(grant?.id===id)grant=null;
    if(watching?.id===id)closeViewer();
    draw();
  }
  function roomAd(id,a){
    const prev=available.get(id);
    if(!a||!valid(a.session)||!clean(a.name,32)||(!a.open&&!valid(a.invite))){
      if(prev?.invite)show('flash',false);forget(id);return;
    }
    if(prev&&prev.session!==a.session)forget(id);
    const invitedNow=valid(a.invite)&&!declined.has(a.invite);
    if(!a.open&&!invitedNow){forget(id);return;}
    const info={kind:['browser','monitor','phone'].includes(a.kind)?a.kind:'window',secure:a.protocol===2||a.protocol===3,distributed:a.protocol===3,name:clean(a.name,32),theme:['city','planet'].includes(a.theme)?a.theme:'sunset',open:!!a.open,session:a.session,invite:invitedNow?a.invite:'',
      directOnly:a.protocol===3&&a.directOnly===true,paused:!!a.paused,count:Math.max(0,Math.min(999,+a.count||0))};
    if(valid(a.returnCode))info.returnCode=a.returnCode;
    available.set(id,info);
    if(watching?.id===id)watching.receiver.emit('remoteVideoMuteState',{muted:info.paused});
    const returning=restoring?.saved.host===id;
    if(invitedNow){
      send(id,{op:'delivered',token:a.invite});
      if(!received.has(a.invite)){
        received.add(a.invite);
        if(!returning)flash(book.contacts[id].name+' приглашает вас','Комната «'+info.name+'»','Войти',()=>join(id),true);
      }
    }
    if(returning)tryReturn();
    draw();
  }
  function receive(id,m){
    if(!m||typeof m.op!=='string')return;
    const r=book.contacts[id],name=clean(m.name,24);
    const face=Number.isInteger(m.face)&&m.face>=0&&m.face<16?m.face:undefined;
    if(r?.state==='blocked')return;
    if(m.op==='request'&&valid(m.ticket)&&name){
      if(r?.state==='friend'){send(id,{op:'accept',ticket:m.ticket,name:book.name,face:book.face});advertise(id);return;}
      if(r?.state==='sent'){
        book.contacts[id]={name,face,state:'friend',ticket:m.ticket};
        send(id,{op:'accept',ticket:m.ticket,name:book.name,face:book.face});advertise(id);contacts();return;
      }
      if(r?.state==='declined'&&r.ticket===m.ticket){send(id,{op:'reject',ticket:m.ticket});return;}
      if(r?.state==='incoming'&&r.ticket===m.ticket)return;
      book.contacts[id]={name,face,state:'incoming',ticket:m.ticket};
      contacts();flash('Заявка в друзья',name+' · '+short(id),'Заявки',desk.requests,true);return;
    }
    if(r?.state!=='friend'&&m.op==='join'){warning('Запрос от неизвестного профиля');return;}
    if(!r)return;
    if(m.op==='cancel'&&r.state==='incoming'&&m.ticket===r.ticket){delete book.contacts[id];contacts();return;}
    if(m.op==='reject'&&r.state==='sent'&&m.ticket===r.ticket){delete book.contacts[id];contacts();flash('Заявка отклонена');return;}
    if((m.op==='accept'||m.op==='friend')&&r.state==='sent'&&m.ticket===r.ticket&&name){
      r.state='friend';r.name=name;r.face=face;contacts();greet(id);
      flash('Теперь вы друзья',name+' · '+short(id),'Друзья',()=>navigate('people'),true);return;
    }
    if(r.state!=='friend')return;
    switch(m.op){
      case 'friend':
        if(name&&(r.name!==name||(face!==undefined&&r.face!==face))){r.name=name;if(face!==undefined)r.face=face;contacts();}
        break;
      case 'remove':
        clearReturn(id);
        if(restoring?.saved.host===id)cancelRestore();
        revoke(id,'lost');invited.delete(id);forget(id);delete book.contacts[id];contacts();break;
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
        const item=admissions.get(id)||waiting.get(id);
        if(item&&item.token===m.token&&item.session===m.session)revoke(id,'left');
        break;
      }
      case 'signal':signal(id,m);break;
    }
  }
  function request(code){
    const id=code.toLowerCase().replace(/[\s-]/g,'');
    if(!valid(id)){flash('Проверьте код','Нужны все 32 символа кода из раздела «Друзья».');return;}
    if(id===me.id){flash('Это ваш собственный код');return;}
    const r=book.contacts[id];
    if(r?.state==='friend'){flash('Этот человек уже в друзьях');return;}
    if(r?.state==='incoming'){flash('Вам уже пришла заявка','Нажмите «Принять» рядом с именем.');return;}
    if(r?.state!=='sent')book.contacts[id]={state:'sent',ticket:random(16),name:''};
    $('friendCode').value='';$('addFriendBox').close();contacts();
    if(online(id))greet(id);else net.dial(id,true);
    flash('Заявка создана','Оставьте приложение открытым. Заявка доставится, когда вы оба будете в сети.');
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
    }else {send(id,{op:'cancel',ticket:r.ticket});delete book.contacts[id];net.s.stopViewing(streamCode(id));}
    contacts();show('flash',false);
  }
  function remove(id){
    if(!anyone(id))return;
    if(room){flash('Сначала завершите эфир','Так удалённый друг не сохранит доступ к текущему показу.');return;}
    confirmAction('Удалить друга?',book.contacts[id].name+' больше не увидит ваши комнаты. Для повторного добавления потребуется код.',()=>{
      if(room)return;
      if(restoring?.saved.host===id)cancelRestore();
      send(id,{op:'remove'});book.contacts[id]={state:'blocked'};
      forget(id);contacts();net.s.stopViewing(streamCode(id));net.links.get(id)?.drop();
    });
  }

  function roomEditor(r){
    if(prepared||phase==='starting'||(room?.id===r?.id&&r))return;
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
    if(phase==='starting'||room?.id===r.id)return;
    r.theme=document.querySelector('input[name="theme"]:checked')?.value||'sunset';r.name=name;r.open=$('access').value==='open';save();
    $('editRoom').close();
    const choosing=$('who').open;
    destinations(busy()||choosing?$('target').value:r.id);
    if(choosing)desk.selectRoom(r.id);
    draw();opts.render();
  }

  $('deleteRoom').onclick=()=>{
    const r=book.rooms.find(x=>x.id===editID);
    if(!r||room?.id===r.id)return;
    confirmAction('Удалить комнату?','Комната «'+r.name+'» исчезнет из вашего списка.',()=>{
      if(room?.id===r.id||phase==='starting')return;
      $('editRoom').close();
      book.rooms=book.rooms.filter(x=>x.id!==r.id);save();destinations();navigate('cast');opts.render();
    });
  };
  function draw(){
    FrameRelaySettings.setBusy(!!watching||!!grant||['starting','live','paused'].includes(phase));
    safety.refresh();put('codeText',me?formatCode(me.id):'');
    inboxUI();desk.render();
  }
  async function open(name){
    if(loading||me)return;
    loading=true;$('createUser').disabled=true;show('signupError',false);
    try{
      const p=await profile(name);
      if(!p)return;
      me=p.identity;book=p.book;
      if(name){book.face=desk.profileFace();save();}
      connectFriends();
      destinations(busy()?'link':book.rooms[0]?.id||'link');
      navigate(screen);opts.render();
      if(name)desk.notifyCreated();
    }catch{
      put('signupError','Не удалось открыть локальный профиль. Запустите «FrameRoom.exe» и разрешите хранение данных в браузере.');
      show('signupError',true);
    }finally{loading=false;$('createUser').disabled=false;opts.render();safety.refresh();}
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
    book.name=n;book.face=desk.profileFace();$('profileBox').close();contacts();for(const [id] of friends())greet(id);
  };
  $('notifyMe').onclick=async()=>{
    closeMenu();if(!me){$('meBtn').click();return;}
    if(!('Notification'in window)){flash('Доступны уведомления внутри приложения');return;}
    if(book.alerts&&Notification.permission==='granted'){book.alerts=false;contacts();flash('Системные уведомления выключены');return;}
    const grant=await Notification.requestPermission().catch(()=>null);
    book.alerts=grant==='granted';contacts();
    flash(book.alerts?'Уведомления включены':'Уведомления остаются в приложении',book.alerts?'Не закрывайте панель, её можно свернуть.':'Для системных уведомлений нужно разрешение браузера.');
  };

  $('access').onchange=()=>put('roomHint',$('access').value==='open'?'При запуске эфира комнату увидят все ваши друзья.':'Комната будет видна только тем, кому вы отправите приглашение.');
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
    put('notifyMe',me?(book.alerts&&window.Notification?.permission==='granted'?'Отключить уведомления Windows':'Включить уведомления Windows'):'Создать профиль');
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
      id,name:r.name||'Профиль '+short(id),state:r.state,face:r.face??(parseInt(id.slice(0,2),16)%16),online:online(id),
      offer:available.has(id),waiting:waiting.has(id),admitted:admissions.has(id)||returns.has(id),watching:viewingFriends.has(id),
      invited:invited.has(id)&&!invited.get(id).entered,excluded:excluded.has(id)
    })).sort((a,b)=>Number(b.online)-Number(a.online)||a.name.localeCompare(b.name,'ru'));
    return {me:me?{name:book.name,face:book.face??3}:null,people,rooms:book?.rooms||[],
      offers:[...available].map(([id,a])=>({...a,id})),selected:target(),title:room?.name||'Показ по ссылке',
      room:room?.id,kind:opts.kind(),count,phase,paused:isPaused,screen,grant:grant?.id,online:enabled,waiting:waiting.size,
      host:watching?.id,watching:!!watching,watchingTitle:watching?available.get(watching.id)?.name||'Просмотр':'',
      private:prefs.privateOnly,relay:prefs.relayOnly};
  }
  const desk=window.createDesk({
    state,selection:()=>selectedFriends,choose:(id,ids)=>{
      if(prepared||restoring)cancelRestore();
      selectedFriends=ids.filter(anyone);destinations(id);
    },
    configure:opts.configure,phoneReady:opts.phoneReady,render:opts.render,copy:opts.copy,flash,navigate,leave:closeViewer,
    edit:id=>roomEditor(book.rooms.find(r=>r.id===id)),manage:()=>safety.show('audience'),
    invite:invitation,join,accept,reject,remove,withdraw,
    cancel:()=>{if(restoring)cancelRestore();if(grant)cancelGrant(grant.token);show('flash',false);},
    decline:id=>{
      const a=available.get(id);if(!a?.invite)return;
      if(restoring?.saved.host===id)cancelRestore();
      declined.add(a.invite);send(id,{op:'decline',token:a.invite});show('flash',false);
      if(a.open)a.invite='';else available.delete(id);draw();
    }
  });
  destinations();draw();

  window.addEventListener('pagehide',()=>{net?.close();window.hideRoomPlayer?.();});
  const initialProfile=open();
  return {
    updateSnapshot,interruptUpdate,restoreUpdate,cancelRestore,
    preparingUpdate:session=>!!prepared&&prepared.session===session&&sameDestination(prepared,target()),
    selected:target,
    sharePhone:desk.sharePhone,
    shareReceiver:desk.shareReceiver,
    flash,invite:()=>desk.invitePeople(),
    live:(choice,publisher,fast)=>{
      if(!choice)return;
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
      broadcast();draw();
    },
    end:()=>{
      screen='cast';
      cancelRestore();
      for(const id of returns.keys())clearReturn(id);
      for(const n of [...anonymous])linkEvent(n,false);
      if(!room)return;
      for(const item of waiting.values())clearTimeout(item.timer);
      for(const id of admissions.keys())record('Зритель отключён',who(id));
      waiting.clear();admissions.clear();excluded.clear();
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
      phase=state;count=viewers;isPaused=hold;
      FrameRelaySettings.setBusy(!!watching||!!grant||['starting','live','paused'].includes(phase));
      $('target').disabled=busy()||loading;
      $('playerInfo').hidden=prefs.privateOnly;
      safety.refresh();
      if(changed)desk.render();
      if(room){
        const ad=room.session+':'+viewers+':'+hold+':'+opts.kind();
        if(ad!==lastAd){lastAd=ad;broadcast();draw();}
      }
    },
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
