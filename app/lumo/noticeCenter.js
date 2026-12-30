// Device-local choices. Contact IDs never go to the panel or localStorage.
// Use the existing per-profile, authenticated local store for the exceptions.
const deskFriends30=new Map();
let deskWrite30=Promise.resolve(),deskClock30=0,deskScreenCount30=1;
function deskTime30(s){return typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s);}
function deskScheduled30(now=new Date()){
 if(!desktop30||!nativePrefs30.hours)return false;
 const {quietFrom:a,quietTo:b}=nativePrefs30;
 const t=String(now.getHours()).padStart(2,'0')+':'+String(now.getMinutes()).padStart(2,'0');
 return a===b|| (a<b?t>=a&&t<b:t>=a||t<b);
}
function deskSchedule30(){
 clearTimeout(deskClock30);
 if(signal.aborted||!desktop30)return;
 if(nativePrefs30.hours){
  const now=new Date();
  const edge=time=>{
   const [h,m]=time.split(':').map(Number),d=new Date(now);
   d.setHours(h,m,0,0);if(d<=now)d.setDate(d.getDate()+1);
   return d-now;
  };
  deskClock30=setTimeout(deskSchedule30,Math.min(edge(nativePrefs30.quietFrom),edge(nativePrefs30.quietTo))+50);
 }
 soundPresence();nativeSync30();
}
function deskSilenced30(uid,kind){
 if(!desktop30&&!window.frameRoomAndroid)return false;
 if(deskScheduled30())return true;
 const rule=deskFriends30.get(uid);
 return !!rule&&(rule.until>Date.now()||(kind==='call'||kind==='missed'?rule.calls:rule.messages));
}
async function deskLoadPreferences30(){
 try{
  const raw=await chatStore.deskPreferences();
  if(raw&&!signal.aborted){
   const rules=JSON.parse(new TextDecoder().decode(raw));
   for(const [uid,rule] of rules)if(typeof uid==='string'&&uid.length<=128&&rule&&typeof rule==='object'){
    deskFriends30.set(uid,{calls:rule.calls===true,messages:rule.messages===true,until:Number.isSafeInteger(rule.until)?rule.until:0,
     tone:[1,2,3].includes(rule.tone)?rule.tone:0});
   }
  }
 }catch{if(!signal.aborted)toast('Не удалось загрузить исключения для уведомлений.');}
 deskSchedule30();
}
function deskSetFriend30(uid,change){
 if(!friends.includes(byUid.get(uid))&&!noticeGroups30().some(g=>g.id===uid))return;
 const rule={...deskFriends30.get(uid),...change};
 if(!rule.tone&&!rule.calls&&!rule.messages&&!(rule.until>Date.now()))deskFriends30.delete(uid);
 else deskFriends30.set(uid,rule);
 const bytes=new TextEncoder().encode(JSON.stringify([...deskFriends30]));
 deskWrite30=deskWrite30.then(()=>chatStore.deskPreferences(bytes))
  .catch(()=>{if(!signal.aborted)toast('Исключение действует до выхода.');return false;});
 if(window.frameRoomAndroid&&!uid.startsWith('g:'))backgroundDelivery.localStyle?.(uid);
 soundPresence();nativeSync30();
}
function noticeGroups30(){
 return [...groups,...Object.values(rooms).filter(r=>r.kind==='group'&&r.g==null)]
  .filter(g=>g.gid&&!g.retired).map(g=>({id:'g:'+g.gid,name:g.name}));
}
function deskRules30(){
 const peopleRows=friends.map(i=>{
  const p=people[i],v=deskFriends30.get(p.uid)||{};
  return `<div class="dnRule"><span>${ava(i,30)}<b>${esc(p.display||p.name)}</b></span>
   <select aria-label="Уведомления от друга" data-dn-peer="${i}">${[['all','Все'],['text','Только сообщения'],['voice','Только звонки'],['off','Отключить'],['pause','Пауза на час']].map(([k,t])=>
    '<option value="'+k+'"'+(k===(v.until>Date.now()?'pause':v.calls?v.messages?'off':'text':v.messages?'voice':'all')?' selected':'')+'>'+t+'</option>').join('')}</select></div>`;
 }).join('');
 const groupRows=groups.map((g,id)=>{
  if(!canMuteGroup(g))return '';
  const until=chatStore.groupMuteUntil(id);
  const selected=until===-1?'off':until?'pause':chatStore.groupAlertMode(id);
  return `<div class="dnRule"><span>${frIcon('group',20)}<b>${esc(g.name)}</b></span>
   <select aria-label="Уведомления группы" data-dn-group="${id}">${[['all','Все сообщения'],['mentions','Упоминания'],['silent','По умолчанию тихо'],['pause',until>0?'До '+new Date(until).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'}):'Пауза на час'],['off','Без звука']].map(([k,t])=>
    '<option value="'+k+'"'+(k===selected?' selected':'')+'>'+t+'</option>').join('')}</select></div>`;
 }).join('');
 return `<details class="deskLook30 dnRules"><summary>Тихие часы, друзья и группы</summary>
  ${nativeCheck30('hours','N01.hours','Не беспокоить по расписанию')}
  <div class="dnTimes"><label>С <input data-dn-time="quietFrom" type="time" value="${nativePrefs30.quietFrom}"></label>
   <label>До <input data-dn-time="quietTo" type="time" value="${nativePrefs30.quietTo}"></label></div>
  <small>По местному времени. Одинаковое время означает весь день. Карточки и звуки отключаются без смены статуса.</small>
  ${peopleRows?'<h4>Друзья</h4><div class="dnList">'+peopleRows+'</div>':''}
  ${groupRows?'<h4>Группы</h4><div class="dnList">'+groupRows+'</div><small>Первые три режима задают правило для каналов без своей настройки. Пауза и «Без звука» действуют на всю группу.</small>':''}
 </details>`;
}
function deskDisplayOptions30(){
 let s='<option value="auto">Автоматически</option>';
 for(let i=1;i<=deskScreenCount30;i++)s+='<option value="'+i+'"'+(String(i)===nativePrefs30.monitor?' selected':'')+'>Экран '+i+'</option>';
 return s;
}
// Rebuild from authorised unread rows and the call journal. No second log
// of messages, thumbnails or remote names to expire, synchronise or unlock.
function deskInboxItems30(){
 const list=[];
 for(const [key,r] of Object.entries(rooms)){
  if(!S.unread[key]||!chatStore.writable(r)||!Array.isArray(r.messages)||r.kind!=='direct'&&!canSetChannelAlerts(key))continue;
  if(r.kind==='direct'&&!friends.includes(r.dm))continue;
  let count=0,last;
  for(const m of r.messages)if(m.unread&&m.user!==SELF){count++;last=m;}
  if(!last)continue;
  list.push({key,count,last,at:last.at,who:r.kind==='direct'?r.dm:null,
   title:r.g!=null?(groups[r.g].name+' · '+r.name):people[r.dm].display||r.name});
 }
 for(const c of callRows().filter(unreadMiss)){
  const i=byUid.get(c.uid);
  if(friends.includes(i))list.push({call:c,who:i,at:c.at,title:people[i].display||people[i].name});
 }
 return list.sort((a,b)=>b.at-a.at);
}
function deskInbox30(){
 if(!desktop30||host.hidden||!people[SELF]?.uid||signal.aborted)return;
 const items=deskInboxItems30(),safe=!capture.state().active&&!api.security.snapshot().pin;
 const incoming=S.invitations.filter(i=>people[i]?.state==='incoming').length;
 const invitations=incoming?'<div class="dnItem"><button data-do="friendInbox">'+frIcon('friends',22)+
  '<span><b>Заявки в друзья</b><small>'+countName(incoming,['новая заявка','новые заявки','новых заявок'])+'</small></span></button></div>':'';
 const lines=invitations+items.map((item,i)=>{
  const text=item.call?'Пропущенный звонок':countName(item.count,['непрочитанное сообщение','непрочитанных сообщения','непрочитанных сообщений']);
  const face=safe&&item.who!=null?ava(item.who,40):frIcon(item.call?'phone':item.who==null?'group':'chat',22);
  return `<div class="dnItem"><button data-dn-open="${i}">${face}<span><b>${safe?esc(item.title):item.call?'Вызов':'Переписка'}</b>
   <small>${esc(text)} · ${new Date(item.at).toLocaleString('ru',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</small></span></button>
   ${item.call&&!safe?'':'<button data-dn-use="'+i+'">'+frIcon(item.call?'phone':'read',16)+(item.call?'Перезвонить':'Прочитано')+'</button>'}</div>`;
 }).join('');
 return {html:lines||'<div class="dnEmpty">'+frIcon('bell',30)+'Непрочитанных сообщений и пропущенных звонков нет</div>',items};
}
function deskOpenInbox30(){
 if(S.writing||recording||voiceModel?.incoming)return;
 const initial=deskInbox30();if(!initial)return;
 present('deskInbox','Уведомления','<div class="dnInbox">'+initial.html+'</div>',
  '<button class="btn" '+act('uiSounds')+'>'+frIcon('tune',16)+'Настроить уведомления</button>','form-sheet dnSheet');
 const pane=$('.dnInbox',dialog);
 let view=initial;
 pane.onclick=e=>{
  if(!e.isTrusted||!pane.isConnected||signal.aborted||host.hidden||capture.state().active)return;
  const b=e.target.closest('[data-dn-open],[data-dn-use]');if(!b)return;
  const use=b.hasAttribute('data-dn-use'),item=view.items[+(use?b.dataset.dnUse:b.dataset.dnOpen)];
  if(!item)return;
  if(item.call){
   if(!unreadMiss(item.call)||!friends.includes(item.who)||people[item.who]?.uid!==item.call.uid)return;
   if(use&&api.security.snapshot().pin)return;
   dismiss();
   if(use){acknowledgeMissedCall(item.call.uid,item.call.sid);requestCall(dm(item.who));}else{navigate('calls',!!S.call);S.missed=true;render({top:true});}
  }else if(chatStore.writable(rooms[item.key])&&rooms[item.key].messages.includes(item.last)){
   if(!use){dismiss();room(item.key,!!S.call,true);return;}
   chatStore.readThrough(item.key,item.last);
   view=deskInbox30();if(view)pane.innerHTML=view.html;
  }
 };
 pane.refresh=()=>{
  const latest=deskInbox30();
  if(!latest)return;
  if(view.html!==latest.html)pane.innerHTML=latest.html;
  view=latest;
 };
}
if(desktop30){
 listen(root,'change',e=>{
  if(!e.isTrusted||signal.aborted||host.hidden)return;
  const el=e.target,v=el.value,d=el.dataset;
  if(d.dnTime&&['quietFrom','quietTo'].includes(d.dnTime)){
   if(deskTime30(v)){nativePrefs30[d.dnTime]=v;saveNative30();deskSchedule30();}
   else el.value=nativePrefs30[d.dnTime];
  }else if(el.hasAttribute('data-dn-monitor')&&(v==='auto'||/^[1-9]\d?$/.test(v)&&+v<=deskScreenCount30)){
   nativePrefs30.monitor=v;saveNative30();
  }else if(d.dnPeer&&friends.includes(+d.dnPeer)&&['all','text','voice','off','pause'].includes(v)){
   deskSetFriend30(people[+d.dnPeer].uid,v==='pause'?{until:Date.now()+3600000}:
    {calls:v==='text'||v==='off',messages:v==='voice'||v==='off',until:0});
  }else if(d.dnGroup&&canMuteGroup(groups[+d.dnGroup])){
   const i=+d.dnGroup;
   if(v==='off'||v==='pause')chatStore.muteGroup(i,v==='off'?-1:60);
   else if(['mentions','all','silent'].includes(v)){chatStore.muteGroup(i,0);chatStore.setGroupAlertMode(i,v);}
   soundPresence();refreshAlertBells();scheduleChannelAlerts();nativeSync30();
  }
 });
 listen(window,'focus',deskSchedule30);
 signal.addEventListener('abort',()=>{clearTimeout(deskClock30);deskFriends30.clear();},{once:true});
}
