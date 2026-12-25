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
  return {...identity,iv,data};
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
    if(old?.storageKey){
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
    const s=this.s;this.s=null;s?.disconnect().catch(()=>{});
    this.links.clear();
  }
  status(on){this.online=on;this.cb.status(on);}
  async boot(){
    if(this.destroyed||this.connecting)return;
    this.connecting=true;
    const old=this.s;this.s=null;
    this.links.clear();this.nextTry.clear();this.status(false);
    if(old)old.disconnect().catch(()=>{});
    const s=this.s=new VDONinjaSDK({host:'wss://wss.vdo.ninja',salt:'vdo.ninja',debug:false});
    const on=(ev,fn)=>s.addEventListener(ev,e=>{if(s===this.s)fn(e.detail);});
    on('dataChannelOpen',d=>this.channel(s,d));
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
    if(!mine||!theirs){dc.close();return;}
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
    const l={dc,at:Date.now(),lastBeat:Date.now(),send:p=>ok&&emit({t:'msg',p}),drop};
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
           !await crypto.subtle.verify(signature,key,decode(a.sig),bytes(peer,me.id,nonce,n,theirs,mine)))return drop();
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
      if(typeof e.data!=='string'||e.data.length>12000)return;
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
  const target=()=>book?.rooms.find(r=>r.id===$('target').value)||null;
  const busy=()=>['starting','paused','live'].includes(phase);
  const send=(id,m)=>net?.send(id,m)===true;
  const anyone=(id)=>book.contacts[id]?.state==='friend';
  function flash(head,detail='',action='',fn=()=>{},notify=false){
    clearTimeout(timer);put('flashHead',head);put('flashText',detail);
    show('flashText',!!detail);show('flashAction',!!action);put('flashAction',action);
    $('flashAction').onclick=()=>{show('flash',false);fn();};
    show('flash',true);timer=setTimeout(()=>show('flash',false),action?17500:5100);
    if(notify&&book?.alerts&&'Notification' in window&&Notification.permission==='granted'&&
        (document.hidden||!document.hasFocus())){
      try{
        const n=new Notification(head,{body:detail,icon:'stream/icon.svg'});
          n.onclick=()=>{
            n.close();window.focus();
            if(action==='Обновления')fn();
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
  function contacts(){save();draw();}
  function navigate(tab){
    if(!['cast','rooms','people'].includes(tab))return;
    closeMenu();screen=tab;
    for(const b of document.querySelectorAll('#nav [data-page]'))b.setAttribute('aria-pressed',String(b.dataset.page===tab));
    show('studio',tab==='cast');document.querySelector('footer').hidden=tab!=='cast';
    show('signup',tab!=='cast'&&!me);
    show('roomPage',tab==='rooms'&&me);show('peoplePage',tab==='people'&&me);
    if(tab!=='cast'&&!me)$('nick').focus();
    if(tab==='cast')opts.render();
    draw();window.scrollTo(0,0);
  }
  function destinations(next){
    const old=next??$('target').value;
    const list=$('target');list.replaceChildren();
    if(me)for(const item of book.rooms)list.add(new Option(item.name,item.id));
    list.add(new Option('По ссылке','link'));list.add(new Option('＋ Создать комнату','create'));
    list.value=[...list.options].some(x=>x.value===old)?old:book?.rooms[0]?.id||'link';
    show('targetLine',true);
  }
  function advertise(id){
    if(!anyone(id))return;
    const allowed=room&&(room.open||invited.has(id));
    const a=allowed?{name:room.name,theme:room.theme,open:room.open,session:room.session,count,paused:isPaused,invite:invited.get(id)?.nonce||''}:null;
    send(id,{op:'room',room:a});
  }
  function broadcast(){for(const [id] of friends())advertise(id);}
  function greet(id){
    const r=book.contacts[id];if(!r)return;
    if(r.state==='sent'){
      r.requestAt=Date.now();send(id,{op:'request',name:book.name,ticket:r.ticket});
    }else if(r.state==='friend'){
      send(id,{op:'friend',name:book.name,ticket:r.ticket});advertise(id);
      if(watching?.id===id)send(id,{op:'watch',session:watching.session,on:true});
    }else if(r.state==='declined')send(id,{op:'reject',ticket:r.ticket});
  }
  function invitation(id){
    if(!room||!anyone(id))return;
    const existing=invited.get(id);
    if(existing&&!existing.entered&&Date.now()-existing.time<4500)return;
    invited.set(id,{nonce:random(16),time:Date.now()});advertise(id);draw();
    if(online(id))flash('Приглашение отправлено',book.contacts[id].name+' · '+room.name);
    else flash('Приглашение ждёт подключения','Друг получит его, если откроет приложение до конца эфира.');
  }
  function withdraw(id){
    if(invited.get(id)?.entered)return;
    invited.delete(id);advertise(id);draw();
  }
  function closeViewer(){
    grant=null;watching=null;
    window.hideRoomPlayer?.();draw();
  }
  function join(id){
    const offer=available.get(id);
    if(!offer||!anyone(id)||!online(id)){flash('Эфир больше не доступен');return;}
    if(phase!=='idle'){flash('Завершите свой показ или предпросмотр','Так изображение плеера не попадёт в ваш эфир.');return;}
    if(watching||grant||document.body.hasAttribute('data-updating'))return;
    const token=random(16);
    grant={token,id,session:offer.session};draw();
    send(id,{op:'join',session:offer.session,token});
    setTimeout(()=>{
      if(grant?.token===token){grant=null;draw();flash('Ведущий не ответил','Проверьте соединение и попробуйте ещё раз.');}
    },12000);
  }
  function joinResult(id,m){
    if(!grant||id!==grant.id||m.token!==grant.token||m.session!==grant.session)return;
    const ad=available.get(id);
    grant=null;
    if(!ad||ad.session!==m.session||!anyone(id)||phase!=='idle'||
       !/^[a-f0-9]{24}$/.test(m.view)||!/^[a-f0-9]{40}$/.test(m.key)){
      draw();flash('Не удалось войти','Комната закрыта или доступ отозван.');return;
    }
    watching={id,session:ad.session};
    show('flash',false);
    window.openRoomPlayer({id:m.view,password:m.key,fast:!!m.fast,title:ad.name+'  ·  '+book.contacts[id].name},
      msg=>{watching=null;send(id,{op:'watch',session:ad.session,on:false});draw();if(msg)flash(msg);},
      ()=>send(id,{op:'watch',session:ad.session,on:true}));
    draw();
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
    const info={name:clean(a.name,32),theme:['city','planet'].includes(a.theme)?a.theme:'sunset',open:!!a.open,session:a.session,invite:invitedNow?a.invite:'',
      paused:!!a.paused,count:Math.max(0,Math.min(999,+a.count||0))};
    available.set(id,info);
    if(invitedNow){
      send(id,{op:'delivered',token:a.invite});
      if(!received.has(a.invite)){
        received.add(a.invite);
        flash(book.contacts[id].name+' приглашает вас','Комната «'+info.name+'»','Войти',()=>join(id),true);
      }
    }
    draw();
  }
  function receive(id,m){
    if(!m||typeof m.op!=='string')return;
    const r=book.contacts[id],name=clean(m.name,24);
    if(r?.state==='blocked')return;
    if(m.op==='request'&&valid(m.ticket)&&name){
      if(r?.state==='friend'){send(id,{op:'accept',ticket:m.ticket,name:book.name});advertise(id);return;}
      if(r?.state==='sent'){
        book.contacts[id]={name,state:'friend',ticket:m.ticket};
        send(id,{op:'accept',ticket:m.ticket,name:book.name});advertise(id);contacts();return;
      }
      if(r?.state==='declined'&&r.ticket===m.ticket){send(id,{op:'reject',ticket:m.ticket});return;}
      if(r?.state==='incoming'&&r.ticket===m.ticket)return;
      book.contacts[id]={name,state:'incoming',ticket:m.ticket};
      contacts();flash('Заявка в друзья',name+' · '+short(id),'Заявки',()=>navigate('people'),true);return;
    }
    if(!r)return;
    if(m.op==='cancel'&&r.state==='incoming'&&m.ticket===r.ticket){delete book.contacts[id];contacts();return;}
    if(m.op==='reject'&&r.state==='sent'&&m.ticket===r.ticket){delete book.contacts[id];contacts();flash('Заявка отклонена');return;}
    if((m.op==='accept'||m.op==='friend')&&r.state==='sent'&&m.ticket===r.ticket&&name){
      r.state='friend';r.name=name;contacts();greet(id);
      flash('Теперь вы друзья',name+' · '+short(id),'Друзья',()=>navigate('people'),true);return;
    }
    if(r.state!=='friend')return;
    switch(m.op){
      case 'friend':if(name&&r.name!==name){r.name=name;contacts();}break;
      case 'remove':
        delete book.contacts[id];invited.delete(id);forget(id);contacts();break;
      case 'room':roomAd(id,m.room);break;
      case 'decline':
      case 'delivered':{
        const i=invited.get(id);if(!i||i.nonce!==m.token)return;
        if(m.op==='decline'&&!i.entered)invited.delete(id);else i.delivered=true;
        draw();break;
      }
      case 'watch':
        if(room&&m.session===room.session&&(room.open||invited.has(id))){
          if(m.on===true)viewingFriends.add(id);else viewingFriends.delete(id);
          draw();
        }
        break;
      case 'join':{
        if(!valid(m.token)||!valid(m.session))return;
        const reply={op:'result',session:m.session,token:m.token};
        if(room?.session===m.session&&(room.open||invited.has(id))){
          Object.assign(reply,{view:room.view,key:room.key,fast:room.fast});
          if(invited.has(id))invited.get(id).entered=true;
          draw();
        }
        send(id,reply);break;
      }
      case 'result':joinResult(id,m);break;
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
    $('friendCode').value='';contacts();
    if(online(id))greet(id);else net.dial(id,true);
    flash('Заявка создана','Оставьте приложение открытым. Заявка доставится, когда вы оба будете в сети.');
  }
  function accept(id){
    const r=book.contacts[id];if(r?.state!=='incoming')return;
    r.state='friend';send(id,{op:'accept',ticket:r.ticket,name:book.name});
    greet(id);contacts();show('flash',false);
    if(!online(id))net.dial(id,true);
  }
  function reject(id){
    const r=book.contacts[id];if(!r)return;
    if(r.state==='incoming'){
      r.state='declined';send(id,{op:'reject',ticket:r.ticket});
    }else {send(id,{op:'cancel',ticket:r.ticket});delete book.contacts[id];net.s.stopViewing(streamCode(id));}
    contacts();show('flash',false);
  }
  function remove(id){
    if(room){flash('Сначала завершите эфир','Так удалённый друг не сохранит доступ к текущему показу.');return;}
    confirmAction('Удалить друга?',book.contacts[id].name+' больше не увидит ваши комнаты. Для повторного добавления потребуется код.',()=>{
      if(room)return;
      send(id,{op:'remove'});book.contacts[id]={state:'blocked'};
      forget(id);contacts();net.s.stopViewing(streamCode(id));net.links.get(id)?.drop();
    });
  }

  function roomEditor(r){
    if(phase==='starting'||(room?.id===r?.id&&r))return;
    editID=r?.id||'';put('roomFormTitle',r?'Изменить комнату':'Новая комната');
    $('roomName').value=r?.name||'';$('access').value=r?.open?'open':'private';
    const theme=r?.theme||(r?'sunset':['sunset','city','planet'][book.rooms.length%3]);
    for(const radio of document.querySelectorAll('input[name="theme"]'))radio.checked=radio.value===theme;
    show('deleteRoom',!!r);
    $('access').onchange();$('editRoom').showModal();$('roomName').focus();
  }
  function choose(id){
    if(busy()&&room?.id!==id){flash('Сначала завершите текущий эфир');return;}
    $('target').value=id;navigate('cast');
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
    $('editRoom').close();destinations(busy()?$('target').value:r.id);draw();opts.render();
  }
  function roomArt(card,item){
    const scene=el(card,'div','roomArt');
    if(item.theme==='city'||item.theme==='planet')glyph(scene,item.theme==='city'?'skyline':'orbit').classList.add('artScene');
    glyph(el(scene,'span','roomStamp'),item.open?'peopleIcon':'filmIcon');
  }
  $('deleteRoom').onclick=()=>{
    const r=book.rooms.find(x=>x.id===editID);
    if(!r||room?.id===r.id)return;
    confirmAction('Удалить комнату?','Комната «'+r.name+'» исчезнет из вашего списка.',()=>{
      if(room?.id===r.id||phase==='starting')return;
      $('editRoom').close();
      book.rooms=book.rooms.filter(x=>x.id!==r.id);save();destinations();draw();opts.render();
    });
  };
  function roomsUI(){
    const offers=$('visiting');offers.replaceChildren();show('visits',available.size);show('noOffers',!available.size);
    for(const [id,a] of available){
      const card=el(offers,'article','room card active');
      roomArt(card,a);
      el(card,'div','type live',a.invite?'Приглашение':'Открыта друзьям');
      el(card,'h3','',a.name);el(card,'p','',book.contacts[id].name+'  ·  '+(a.paused?'На паузе':'В эфире')+'  ·  Зрителей '+a.count);
      const row=el(card,'div','socialRow');
      button(row,grant?.id===id?'Входим…':'Войти',()=>join(id),'green',!!grant||!!watching);
      if(a.invite)button(row,'Отклонить',()=>{
        declined.add(a.invite);send(id,{op:'decline',token:a.invite});show('flash',false);
        if(a.open)a.invite='';else available.delete(id);draw();
      },'minor');
    }
    const mine=$('owned');mine.replaceChildren();
    for(const r of book.rooms){
      const live=room?.id===r.id,card=el(mine,'article','room card'+(live?' active':''));
      roomArt(card,r);
      el(card,'div','type'+(live?' live':''),live?(isPaused?'На паузе':'В эфире')+'  ·  Зрителей '+count:'Моя комната');
      el(card,'h3','',r.name);const access=el(card,'p','roomAccess');glyph(access,r.open?'peopleIcon':'lock');el(access,'span','',r.open?'Все мои друзья':'Только приглашённые');
      const row=el(card,'div','socialRow');
      button(row,live?'Пригласить':'Начать показ',()=>live?navigate('people'):choose(r.id),'green',!live&&busy());
      if(live)button(row,'К эфиру',()=>navigate('cast'));
      else{
        const edit=button(row,'',()=>roomEditor(r),'minor editIcon');
        edit.title='Настроить комнату';edit.setAttribute('aria-label','Настроить комнату');glyph(edit,'settingsIcon');
      }
    }
    if(!book.rooms.length)el(mine,'div','empty','Создайте комнату и укажите, кто сможет войти.');
  }
  function peopleUI(){
    put('availability',!enabled?'Подключаемся к сети друзей…':room?'Пригласите друзей в «'+room.name+'»':'Добавляйте друзей по коду и приглашайте их в свои комнаты.');


    put('codeText',room?'Скопировать мой код':formatCode(me.id));
    const pending=$('requestList'),list=$('friendList');pending.replaceChildren();list.replaceChildren();
    const visible=entries().filter(([,r])=>['friend','incoming','sent'].includes(r.state));
    visible.sort((a,b)=>Number(online(b[0]))-Number(online(a[0])));
    for(const [id,r] of visible){
      const accepted=r.state==='friend',there=online(id);
      const row=el(accepted?list:pending,'div','person');
      const label=pair(id,r).name;
      el(row,'div','avatar',r.name?Array.from(label)[0].toUpperCase():'…');
      const info=el(row,'div','copyName');
      el(info,'b','',label);
      const desc=r.state==='incoming'?'Заявка от друга':r.state==='sent'?(there?'Ждём ответа':'Ожидает подключения'):there?'В сети':'Не в сети';
      el(info,'p','',desc+'  ·  '+short(id)).title=formatCode(id);
      if(r.state==='incoming'){
        button(row,'Принять',()=>accept(id),'green');
        button(row,'Отклонить',()=>reject(id),'minor');
      }else if(r.state==='sent'){
        button(row,'Отменить',()=>reject(id),'minor');
      }else{
        const a=available.get(id),i=invited.get(id);
        if(viewingFriends.has(id))el(row,'b','watching','Смотрит эфир');
        if(a&&!room)button(row,'Войти',()=>join(id),'green');
        if(room){
          if(i&&!i.entered)button(row,'Отозвать',()=>withdraw(id),'minor');
          if(!viewingFriends.has(id))button(row,i?.entered?'Позвать снова':i?.delivered?'Доставлено':i?(there?'Отправлено':'В очереди'):'Пригласить',()=>invitation(id),'green',!!i&&!i.entered);
        }
        const erase=button(row,'',()=>remove(id),'minor removeIcon');
        erase.title='Удалить из друзей';erase.setAttribute('aria-label','Удалить из друзей');glyph(erase,'trashIcon');
      }
    }
    show('pendingPanel',pending.childElementCount);
    put('friendsCount',friends().length?'Мои друзья  ·  '+friends().filter(([id])=>online(id)).length+' в сети':'Мои друзья');
    if(!list.childElementCount){
      const empty=el(list,'div','empty peopleEmpty');glyph(empty,'peopleIcon');el(empty,'b','','Пока нет друзей');el(empty,'p','','Передайте свой код другу или введите его код выше.');
    }
  }
  function draw(){
    const incoming=entries().filter(([,r])=>r.state==='incoming').length;
    const offers=Array.from(available.values()).filter(a=>a.invite).length;
    put('pBadge',incoming);show('pBadge',incoming);put('rBadge',offers||available.size);show('rBadge',available.size);
    rail();
    $('dot').classList.toggle('on',enabled);
    if(!me)return;
    if(screen==='rooms')roomsUI();
    if(screen==='people')peopleUI();
  }
  async function open(name){
    if(loading||me)return;
    loading=true;$('createUser').disabled=true;show('signupError',false);
    try{
      const p=await profile(name);
      if(!p)return;
      me=p.identity;book=p.book;
      net=new Network(me,book,{
        status:on=>{enabled=on;if(!on)available.clear();draw();},
        receive,ready:id=>{greet(id);draw();},gone:id=>{viewingFriends.delete(id);available.delete(id);draw();}
      });
      destinations(busy()?'link':book.rooms[0]?.id||'link');
      navigate(screen);opts.render();
    }catch{
      put('signupError','Не удалось открыть локальный профиль. Запустите «FrameRoom.exe» и разрешите хранение данных в браузере.');
      show('signupError',true);
    }finally{loading=false;$('createUser').disabled=false;}
  }
  $('makeUser').onsubmit=e=>{e.preventDefault();const n=clean($('nick').value,24);if(n)open(n);};
  $('addForm').onsubmit=e=>{e.preventDefault();request($('friendCode').value);};
  $('myCode').onclick=async()=>{
    try{await navigator.clipboard.writeText(formatCode(me.id));flash('Код скопирован','Отправьте его только тому, кого хотите добавить.');}
    catch{if(room){flash('Браузер не разрешил копирование кода');return;}const r=document.createRange();r.selectNodeContents($('codeText'));getSelection().removeAllRanges();getSelection().addRange(r);flash('Скопируйте выделенное сочетанием Ctrl + C');}
  };
  $('meBtn').onclick=()=>{
    if(!me)return navigate('people');
    $('editName').value=book.name;$('profileBox').showModal();
  };
  $('cancelName').onclick=()=>$('profileBox').close();
  $('renameForm').onsubmit=e=>{
    e.preventDefault();const n=clean($('editName').value,24);if(!n)return;
    book.name=n;$('profileBox').close();contacts();for(const [id] of friends())greet(id);
  };
  $('notifyMe').onclick=async()=>{
    closeMenu();if(!me){navigate('people');return;}
    if(!('Notification'in window)){flash('Доступны уведомления внутри приложения');return;}
    if(book.alerts&&Notification.permission==='granted'){book.alerts=false;contacts();flash('Системные уведомления выключены');return;}
    const grant=await Notification.requestPermission().catch(()=>null);
    book.alerts=grant==='granted';contacts();
    flash(book.alerts?'Уведомления включены':'Уведомления остаются в приложении',book.alerts?'Не закрывайте панель, её можно свернуть.':'Для системных уведомлений нужно разрешение браузера.');
  };
  $('createRoom').onclick=()=>roomEditor();
  $('access').onchange=()=>put('roomHint',$('access').value==='open'?'Когда начнётся эфир, все добавленные друзья увидят комнату и смогут войти.':'Комната будет видна только тем, кому вы отправите приглашение.');
  $('roomForm').onsubmit=saveRoom;
  $('cancelRoom').onclick=()=>$('editRoom').close();
  $('confirmNo').onclick=()=>$('confirmSocial').close();
  $('dismissFlash').onclick=()=>show('flash',false);
  for(const b of document.querySelectorAll('#nav [data-page]'))b.onclick=()=>navigate(b.dataset.page);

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
    for(const [id,r] of entries())if(r.state==='incoming')add(r.name,'Заявка в друзья',()=>navigate('people'));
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
  const newRoom=()=>{
    if(!me){navigate('rooms');return;}
    if(phase==='starting')return;
    roomEditor();
  };
  function addFriend(){
    navigate('people');if(me)$('friendCode').focus();
  }
  function rail(){
    const title={cast:'Студия',rooms:'Комнаты',people:'Друзья'};
    put('pageTitle',title[screen]);
    $('meBtn').title=me?'Настроить профиль':'Создать профиль';
    put('meName',me?book.name:'Гость');
    put('meStatus',me?(enabled?'В сети':'Подключение…'):'Создать профиль');
    if(me)put('userLetter',Array.from(book.name)[0].toUpperCase());
    const roomList=$('railRooms');roomList.replaceChildren();
    show('railPlus',!!book?.rooms.length);
    if(!book?.rooms.length){
      const b=button(roomList,'',newRoom,'railEmpty');glyph(b,'plusIcon');el(b,'span','','Создать комнату');
    }
    for(const r of book?.rooms||[]){
      const selected=screen==='cast'&&r.id===$('target').value;
      const b=button(roomList,'',()=>{
        if(busy()&&r.id!==room?.id)navigate('rooms');else choose(r.id);
      },selected?'selected':'');
      b.title=r.name+(r.open?' · Для всех друзей':' · По приглашению');
      glyph(el(b,'span','roomMini'+(r.open?' alt':'')),r.open?'peopleIcon':'filmIcon');
      el(b,'span','name',r.name);
      if(room?.id===r.id)el(b,'span','liveDot');
      else if(!r.open)glyph(b,'lock');
    }
    const group=friends().filter(([id])=>online(id));
    const people=$('railOnlineList');people.replaceChildren();
    show('railFriendsWrap',!!group.length);put('railOnline','В сети  ·  '+group.length);
    for(const [id,r] of group){
      const b=button(people,'',()=>{
        if(room&&!viewingFriends.has(id)&&!invited.has(id)){
          flash('Позвать в «'+room.name+'»?',r.name,'Пригласить',()=>invitation(id));return;
        }
        if(available.has(id)&&phase==='idle')join(id);
        else navigate('people');
      });
      b.title=room&&!viewingFriends.has(id)&&!invited.has(id)?'Пригласить в эфир':available.has(id)?'Смотреть эфир':'Открыть список друзей';
      const avatar=el(b,'span','avatar',Array.from(r.name)[0]?.toUpperCase());el(avatar,'i','onDot');
      el(b,'span','name',r.name);
      if(viewingFriends.has(id))glyph(b,'eye');
      else if(available.has(id))glyph(b,'go');
      else if(room)glyph(b,invited.has(id)?'check':'plusUser');
    }
    if(!me){
      put('introTitle','Смотрите вместе');
      put('introDetail','Создайте профиль, чтобы приглашать друзей без ссылок.');
    }else{
      put('introTitle',available.size?'Сейчас в эфире':friends().length?'Друзья в сети  ·  '+group.length:'Добавьте первого друга');
      put('introDetail',available.size?[...available.values()].map(o=>o.name).join('   ·   '):
        group.length?group.map(([,r])=>r.name).join(', '):friends().length?'Пока никого нет в сети. Можно отправить приглашение во время эфира.':'Обменяйтесь кодами один раз и смотрите вместе.');
    }
    const a=$('introAction');a.replaceChildren();
    el(a,'span','',!me?'Создать профиль':available.size?'К комнатам':friends().length?'К друзьям':'Добавить друга');glyph(a,'arrow');
    a.onclick=()=>navigate(me&&available.size?'rooms':'people');
    show('topAdd',screen!=='people');show('quickAlerts',false);
    inboxUI();
  }
  $('railPlus').onclick=newRoom;
  $('topAdd').onclick=addFriend;
  $('status').onclick=()=>navigate('cast');
  $('bell').onclick=showInbox;
  $('quickAlerts').onclick=()=>{if($('inbox').hidden)showInbox();};
  $('closeInbox').onclick=closeMenu;
  for(const b of document.querySelectorAll('#nav button,.railEnd button'))b.title=b.textContent.trim();
  document.addEventListener('pointerdown',e=>{
    if(!e.target.closest?.('#inbox,#bell,#quickAlerts'))closeMenu();
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu();});
  let previousTarget='link';
  $('target').onfocus=()=>{previousTarget=$('target').value;};
  $('target').onchange=()=>{
    if($('target').value==='create'){
      $('target').value=previousTarget||'link';newRoom();return;
    }
    previousTarget=$('target').value;opts.render();rail();
  };
  rail();

  window.addEventListener('pagehide',()=>{net?.close();window.hideRoomPlayer?.();});
  open();
  return {
    selected:target,
    invite:()=>navigate('people'),
    live:(choice,id,key,fast)=>{
      if(!choice)return;
      room={...choice,view:id,key,fast,session:random(16)};
      invited.clear();lastAd='';broadcast();draw();
    },
    end:()=>{
      if(!room)return;
      room=null;invited.clear();viewingFriends.clear();broadcast();lastAd='';show('flash',false);draw();
      if(screen!=='cast')navigate('cast');
    },
    update:(state,viewers,hold)=>{
      phase=state;count=viewers;isPaused=hold;
      $('target').disabled=busy();
      if(room){
        const ad=room.session+':'+viewers+':'+hold;
        if(ad!==lastAd){lastAd=ad;broadcast();draw();}
      }
    },
    viewing:()=>!!watching,
    joining:()=>!!grant||saving>0,
    notifyUpdate:(version,openUpdates)=>{
      if(!$('flash').hidden)return false;
      flash('Доступна FrameRoom '+version,'Можно обновиться с сохранением профиля.','Обновления',openUpdates,true);
      return true;
    },
    active:()=>!!room
  };
};
})();
