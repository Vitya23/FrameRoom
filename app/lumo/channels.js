// Authenticated participants announce their own seats directly. The old
// owner relay remains a display-only fallback for mixed-version groups.
const forwarded=new Map(),viaGroup=new Map();
const activeChannels=()=>api.voice()?.state().channels||[];
const friendRooms=()=>activeChannels().filter(c=>c.access==='friends'&&!c.roomKey);
function distributePresence(){
 const now=new Map();
 for(const c of activeChannels()){
  if(c.privateReturn||!c.roomKey||!c.access)continue;
  const key=chatLookup(c.roomKey),r=rooms[key];
  if(r?.kind!=='voice'||!manageChat(r)||!voiceUids(key).includes(c.id))continue;
  for(const i of r.people){
   const to=people[i]?.uid;
   if(to===c.id||!reachable(i)||!friends.includes(i)||!voiceUids(key).includes(to))continue;
   const entry={op:'channelPresence',a:c.roomKey,host:c.id,sid:c.sid,count:c.count,occupants:c.occupants,
    access:c.access==='friends'&&r.friendsOpen?'friends':'group'};
   const id=to+':'+c.id+':'+c.roomKey,prior=forwarded.get(id);
   // A newly added member cannot resolve the channel before the group
   // manifest arrives. Its acknowledgement triggers another render.
   if(chatStore.waitingGroup(to,groups[r.g].gid)){
    if(prior)now.set(id,prior);
    continue;
   }
   const version=JSON.stringify(entry);
   if(prior?.version===version||api.send(to,entry))now.set(id,{entry,to,version});
  }
 }
 for(const [id,{to,entry}] of forwarded){
  if(!now.has(id)&&reachable(byUid.get(to)))api.send(to,{op:'channelPresence',a:entry.a,host:entry.host,sid:entry.sid,count:0});
 }
 forwarded.clear();
 for(const [id,record] of now)forwarded.set(id,record);
 for(const [key,c] of viaGroup){
  if(!reachable(byUid.get(c.owner))||c.roomKey!==chatAddress(key)||!voiceUids(key).includes(c.id))viaGroup.delete(key);
 }
}
function receivePresence(from,b){
 const key=chatLookup(b.a),r=rooms[key];
 if(r?.kind!=='voice'||!roleVoice30(r)||groups[r.g]?.owner!==from||!reachable(byUid.get(from))||
    b.host===from||!voiceUids(key).includes(b.host)||!Number.isInteger(b.count)||b.count<0||b.count>6||
    typeof b.sid!=='string'||!/^[a-f0-9]{32}$/.test(b.sid))return;
 if(!b.count){
  if(viaGroup.get(key)?.sid===b.sid&&viaGroup.get(key)?.id===b.host)viaGroup.delete(key);
 }else{
  const occupants=Array.isArray(b.occupants)&&b.occupants.length===b.count?b.occupants.map(p=>({
   id:p?.id===people[SELF]?.uid||voiceUids(key).includes(p?.id)?p.id:'',name:chatStore.clean(p?.name,32)||'Участник',
   face:Number.isInteger(p?.face)&&p.face>=0&&p.face<16?p.face:3
  })):undefined;
  viaGroup.set(key,{owner:from,id:b.host,sid:b.sid,roomKey:b.a,title:r.name,via:true,occupants,
   count:b.count,access:r.friendsOpen&&b.access==='friends'?'friends':'group'});
 }
 if(!host.hidden)queueVoiceRender();
}
function findChannel(key){
 const r=rooms[key];
 if(!r||r.kind!=='voice'&&r.kind!=='group'||!roleVoice30(r))return null;
 if(r.guest)return friendRooms().find(c=>c.sid===r.guest.sid&&c.id===r.guest.id);
 const address=chatAddress(key);
 if(!address)return null;
 const ids=voiceUids(key);
 const candidates=activeChannels().filter(c=>c.roomKey===address);
 const direct=candidates.filter(c=>!c.privateReturn&&ids.includes(c.id)).sort((a,b)=>a.id<b.id?-1:1)[0];
 const relayed=viaGroup.get(key);
 return direct||(relayed&&ids.includes(relayed.id)&&reachable(byUid.get(relayed.owner))?relayed:
  candidates.find(c=>c.privateReturn)||null);
}
function groupVoiceChanged30(uid){
 if(voiceDestroyed||signal.aborted)return;
 voiceAudience='';
 api.voice()?.groupChanged?.(typeof uid==='string'?uid:undefined);
 if(!host.hidden)queueVoiceRender();
}
function rosterFor(key,entry=findChannel(key)){
 if(!inCall(key))return directoryPeople(key,entry);
 const self={i:SELF,name:people[SELF].display,muted:voiceMuted(SELF),speaking:voicePeer(SELF)?.speaking};
 // Keep the last visible directory during admission, only for this call
 // and coordinator. These passive rows never enable participant controls.
 const call=voiceModel?.call;
 if(call?.awaitingRoster&&entry?.sid===call.sid&&entry.id===call.host){
  const shown=directoryPeople(key,entry).filter(p=>p.i!==SELF).slice(0,5);
  return [self,...shown.map(p=>({...p,connecting:true}))];
 }
 // Membership and media readiness are independent. A peer with a pending
 // invite is not a member. An admitted peer negotiating ICE still is.
 const peopleHere=[self];
 for(const i of S.call.others){
  const p=voicePeer(i);
  if(!p?.admitted&&p?.phase!=='active')continue;
  peopleHere.push({i,name:people[i].display,muted:voiceMuted(i),speaking:p.speaking,connecting:p.phase!=='active'});
 }
 return peopleHere;
}
function directoryPeople(key,entry){
 if(!entry)return [];
 const members=new Set(key?[people[SELF]?.uid,...voiceUids(key)]:[]);
 const seen=new Set(),result=[];
 for(const [n,p] of (entry.occupants||[entry]).entries()){
  const uid=!n?entry.id:p.id;
  // Anonymous guests can have identical names. Only merge known IDs.
  if(uid&&seen.has(uid))continue;
  if(uid)seen.add(uid);
  const i=!n||members.has(uid)?byUid.get(uid):undefined;
  result.push({i,name:people[i]?.display||p.name||'Участник',face:p.face});
 }
 return result;
}
function channelFace(p,size){
 return p.i!=null?ava(p.i,size):'<span class="avatar" style="--size:'+size+'px"><img alt="" src="'+esc(ASSETS['face-'+(p.face??3)])+'"></span>';
}
function occupantsHtml(list,local=false,key=''){
 if(!list.length)return '';
 return '<div class="channel-people" aria-label="В разговоре">'+list.map(p=>{
  if(p.connecting){
   const waiting=local&&p.i!=null&&!voiceModel?.call?.awaitingRoster;
   const stage=waiting?esc(healthStage30(p.i)):'Сверяем состав…';
   return '<span class="channel-person connecting" title="'+stage+'"'+(waiting?' data-health-wait="'+p.i+'"':'')+'>'+channelFace(p,23)+
    '<span class="truncate">'+esc(p.name)+'</span><span aria-label="'+stage+'">'+icon('Clock3',14)+'</span></span>';
  }
  const tag=p.i!=null?'button':'span';
  const sharing=key&&p.i!=null&&streamChoices(key).some(o=>o.host===p.i);
  const activity=sharing?'<span aria-label="Показывает экран">'+frIcon('screen',16)+'</span>':'';
  const meter=local&&p.i!=null?'<span class="seatMic30" aria-label="'+(p.muted?'Микрофон выключен':p.speaking?'Говорит':'Микрофон включён')+'">'+frIcon(p.muted?'mute':p.speaking?'wave':'mic',16)+'</span>':'';
  return '<'+tag+' class="channel-person" '+(p.i!=null?'data-id="V05.member" ':'')+(p.i!=null?participantTrigger(p.i,local?'seated':'channel')+(local?' data-seated="'+p.i+'"':''):'title="Для настройки звука войдите в разговор"')+'>'+
   channelFace(p,23)+'<span class="truncate">'+esc(p.name)+'</span>'+
   activity+meter+(p.i!=null?participantMutedIcon(p.i)+'<span class="person-more">'+icon('Ellipsis',16)+'</span>':'')+'</'+tag+'>';
 }).join('')+'</div>';
}
let channelPublic=false;
function channelHint30(){
 return channelPublic?'Без приглашения войдут участники группы и друзья того, кто начал разговор.':'Участники останутся в канале. Новым гостям понадобится приглашение.';
}
function accessChoice(config=S.dialog==='channelAccess'){
 if(config)return `<div class="channel-access"><button class="choice gate30" type="button" data-id="G04.gate" role="switch" aria-checked="${!channelPublic}" ${act('toggleAccess')}>
  <span>Закрыть вход новым гостям</span><span class="switch ${channelPublic?'':'on'}"><i></i></span></button></div>`;
 return '<div class="channel-access">'+compactRadio(channelPublic?'UsersRound':'LockKeyhole',
  channelPublic?'Открытый канал':'Закрытый канал',channelPublic?
   'Без приглашения войдут участники группы и друзья того, кто начнёт разговор.':
   'Войти могут участники группы и приглашённые гости.',channelPublic,'toggleAccess')+'</div>';
}
function channelAccessLabel(open){
 return '<span class="access-badge '+(open?'public':'')+'" title="'+
  (open?'Участники группы и друзья того, кто начал разговор':'Только группа и приглашённые')+'">'+
  icon(open?'UsersRound':'LockKeyhole',13)+(open?'Открытый':'Закрытый')+'</span>';
}
const branchFolds30=new Set();
function channelSections(g,side){
 const categories=g.categories||[],edit=canManageGroup(g.id);
 const create=edit?'<button class="new-category" '+act('newCategory',g.id)+'>'+icon('FolderPlus',16)+'Новая категория</button>':'';
 // Both trees have a header action for categories. Leave a fallback
 // when the owner has moved the last text channel into a category.
 const compactTools=side&&g.channels.some(k=>rooms[k].kind==='text'&&!rooms[k].category);
 const tools=compactTools?'':edit&&side?'<div class="channel-create"><button class="jump add-channel" '+act('newchannel',g.id)+'>'+
  icon('Plus',17)+'Новый канал</button>'+create+'</div>':create;
 const ungrouped=g.channels.filter(k=>!rooms[k].category);
 const main=[['text','Текстовые каналы'],['voice','Голосовые каналы'],['stream','Трансляции']].map(([kind,label])=>{
  const keys=ungrouped.filter(k=>rooms[k].kind===kind);
  if(!keys.length)return '';
  const token=g.id+'|'+kind,folded=branchFolds30.has(token);
  const settings=side&&edit?ib('branchSettings30','Ellipsis','Действия раздела «'+label+'»',token,'ico tiny sectionEdit',16).replace('<button ','<button data-id="G02.editSection" '):'';
  const baseAction=compactTools&&kind==='text';
  const plus=edit?ib(baseAction?'newchannel':'branchPlus30','Plus','Добавить канал',baseAction?g.id:token,'ico tiny sectionPlus',16).replace('<button ','<button data-id="G02.manage" '):'';
  return '<section class="channel-section '+kind+'" aria-label="'+label+'"><div class="branchHead row">'+
    '<button class="sectionFold grow" data-id="G02.fold" '+act('branchFold30',token)+' aria-expanded="'+!folded+'"><span class="cut">'+label+'</span>'+icon('ChevronDown',14)+'</button>'+settings+plus+'</div>'+
    (folded?'':'<div class="channelBranch">'+keys.map(k=>channelRow(k,side)).join('')+'</div>')+'</section>';
 }).join('');
 const first='<div class="channel-category uncategorized" data-category="" data-group="'+g.id+'">'+
  (categories.length&&edit&&!ungrouped.length?'<div class="category-home">Без категории</div>':'')+main+'</div>';
 return first+categories.map(c=>{
  const keys=g.channels.filter(k=>rooms[k].category===c.id),folded=g.collapsed?.includes(c.id);
  const token=g.id+'|'+c.id,unread=keys.reduce((n,k)=>n+(S.unread[k]||0),0);
  const label=esc(c.name),live=folded&&keys.some(k=>stream(k));
  const mentioned=folded&&keys.some(k=>mentionBadge(k));
  const badge=(mentioned?'<span class="mention-badge" aria-label="Есть непрочитанные упоминания">@</span>':'')+
   (folded&&unread?unreadBadge30(unread):'');
  return '<section class="channel-category named" data-category="'+esc(c.id)+'" data-group="'+g.id+'" aria-label="'+label+'">'+
   '<div class="category-head"><button class="category-toggle" '+act('toggleCategory',token,c.name)+' aria-expanded="'+!folded+'">'+
    icon(folded?'ChevronRight':'ChevronDown',15)+'<span class="truncate">'+label+'</span>'+
    (live?'<i class="hot"></i>':'')+badge+'<small>'+keys.length+'</small></button>'+
    (edit?ib('editCategory','Ellipsis','Изменить категорию',token,'tiny ico sectionEdit',17).replace('<button ','<button data-id="G02.editSection" ')+
     ib('branchPlus30','Plus','Добавить канал',token,'ico tiny sectionPlus',16).replace('<button ','<button data-id="G02.manage" '):'')+'</div>'+
    (folded?'':keys.length?keys.map(k=>'<div class="channel-section '+rooms[k].kind+'">'+channelRow(k,side)+'</div>').join(''):
      '<p class="category-empty">'+(edit?'Перетащите канал сюда':'Нет каналов')+'</p>')+'</section>';
 }).join('')+tools;
}
function categorySelect(g,id,selected=''){
 return '<label class="category-field">Категория<select id="'+id+'"><option value="">Без категории</option>'+
  (g.categories||[]).map(c=>'<option value="'+esc(c.id)+'"'+(selected===c.id?' selected':'')+'>'+esc(c.name)+'</option>').join('')+'</select></label>';
}
function toggleCategory(g,id){
 if(!g?.categories?.some(c=>c.id===id))return;
 const local=new Set(g.collapsed);
 if(!local.delete(id))local.add(id);
 g.collapsed=[...local];chatStore.schedule();
}
function changeChannelTree(g,change){
 if(!g||groups[g.id]!==g||!canManageGroup(g.id)||chatStore.needsRepair())return false;
 const {categories,channels,collapsed}=g,old=channels.map(k=>rooms[k].category);
 change();
 if(syncGroup(g.id))return true;
 Object.assign(g,{categories,channels,collapsed});
 channels.forEach((k,i)=>rooms[k].category=old[i]);
 return false;
}
function updateCategory(g,id,name){
 const list=g?.categories||[];
 if(id&&!list.some(c=>c.id===id))return false;
 if(name==null&&!id)return false;
 return changeChannelTree(g,()=>{
  if(name==null){
   g.categories=list.filter(c=>c.id!==id);
   g.collapsed=(g.collapsed||[]).filter(c=>c!==id);
   for(const key of g.channels)if(rooms[key].category===id)rooms[key].category=undefined;
  }else if(id)g.categories=list.map(c=>c.id===id?{id,name}:c);
  else g.categories=[...list,{id:chatStore.nonce(),name}];
 });
}
// Default sections remain separated by kind. A custom category can order
// different kinds together, without changing their type or permissions.
function channelSiblings(key,category){
 const r=rooms[key],g=groups[r?.g];
 return g?.channels.filter(k=>k!==key&&(rooms[k].category||'')===category&&(category||rooms[k].kind===r.kind))||[];
}
function moveChannel(key,category,before='',saveAccess=false){
 const r=rooms[key],g=groups[r?.g];
 if(!g?.channels.includes(key)||!canManageGroup(g.id)||category&&!g.categories?.some(c=>c.id===category))return false;
 const siblings=channelSiblings(key,category);
 if(before&&!siblings.includes(before))return false;
 const index=g.channels.indexOf(key);
 if((r.category||'')===category&&(g.channels.slice(index+1).find(k=>siblings.includes(k))||'')===before)return !saveAccess||syncGroup(g.id);
 return changeChannelTree(g,()=>{
  const list=g.channels.filter(k=>k!==key);
  const at=before?list.indexOf(before):siblings.length?list.indexOf(siblings.at(-1))+1:list.length;
  list.splice(at,0,key);
  g.channels=list;r.category=category||undefined;
  if(category)g.collapsed=(g.collapsed||[]).filter(c=>c!==category);
 });
}
function categoryDialog(g,id=''){
 if(!canManageGroup(g?.id))return;
 const current=g.categories?.find(c=>c.id===id);
 if(id&&!current)return;
 if(!id&&g.categories?.length>=chatStore.categoryLimit)return toast('В группе уже '+chatStore.categoryLimit+' категории.');
 const remove=id?'<button class="btn quiet category-remove" '+act('deleteCategory',g.id+'|'+id)+'>'+icon('Trash2',16)+'Удалить</button>':'';
 present('category',id?'Изменить категорию':'Новая категория',
  '<p class="hint">Группа «'+esc(g.name)+'»</p><label class="inputwrap">Название категории<span class="field">'+icon('FolderPlus',18)+
  '<input id="categoryName" maxlength="48" autocomplete="off" autofocus placeholder="Например, Вечерние игры" value="'+esc(current?.name)+'"></span></label>'+
  '<small id="validation" role="alert"></small>',actions('saveCategory',id?'Сохранить':'Создать',true,'close','primary',remove),'form-sheet');
 const input=$('#categoryName',dialog),submit=$('#submit',dialog);
 submit.dataset.val=g.id+'|'+id;
 const validate=()=>{
  const name=chatStore.clean(input.value,48);
  const duplicate=g.categories?.some(c=>c.id!==id&&c.name.toLowerCase()===name.toLowerCase());
  $('#validation',dialog).textContent=duplicate?'Это название уже занято.':'';
  submit.disabled=!name||duplicate||name===current?.name;
 };
 input.addEventListener('input',validate);
 input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();submit.click();}});
 input.select();validate();
}
function channelPreferences30(v,r){
 return (canSetChannelAlerts(v)?'<button class="secondary" data-id="G02.pin" '+act('configPin30',v)+'>'+frIcon('pin',16)+(r.pinnedChannel?'Открепить':'Закрепить у меня')+'</button>'+
   '<button class="secondary" data-id="G06.channel" aria-expanded="false" aria-controls="channelAlerts30" '+act('configBell30',v)+'>'+frIcon('bell',16)+'Уведомления</button><div id="channelAlerts30" hidden></div>':'');
}
function channelMoveDialog(key){
 const r=rooms[key],g=groups[r?.g];
 if(!g?.channels.includes(key)||!canManageGroup(g.id))return;
 present('moveChannel',esc(r.name),'<div class="stack" data-zone="G02">'+channelPreferences30(key,r)+
  categorySelect(g,'channelDestination',r.category)+'<label class="category-field">Положение<select id="channelPosition"></select></label>'+
  '<p class="hint">Вне категорий каналы разделены по типу.</p></div>',
  actions('saveChannelMove','Сохранить'),'form-sheet detail30 channelConfig30');
 $('#channelDestination',dialog).dataset.id='G02.destination';
 $('#channelPosition',dialog).dataset.id='G02.position';
 $('#submit',dialog).dataset.id='G02.move';
 bindChannelPosition30(key);
}
function bindChannelPosition30(key){
 const r=rooms[key],g=groups[r.g];
 $('#submit',dialog).dataset.val=key;
 const destination=$('#channelDestination',dialog),position=$('#channelPosition',dialog);
 const refresh=()=>{
  const siblings=channelSiblings(key,destination.value);
  const places=Array.from({length:siblings.length+1},(_,i)=>{
   const label=i===0?'Первая':i===siblings.length?'Последняя':i===1?'Вторая':String(i+1)+'-я';
   return new Option(label,siblings[i]||'');
  });
  position.replaceChildren(...places);
  position.value=destination.value===(r.category||'')&&g.channels.slice(g.channels.indexOf(key)+1).find(k=>siblings.includes(k))||'';
 };
 destination.addEventListener('change',refresh);refresh();
 if(S.dialog==='moveChannel')destination.focus();
}
function unreadBadge30(n){
 return '<span class="channel-unread" aria-label="Непрочитанных сообщений — '+n+'">'+frIcon('chat',13)+(n>99?'99+':n)+'</span>';
}
function channelRow(key,side){
 const r=rooms[key],on=roomOpen()&&S.room===key;
 const entry=findChannel(key),voice=r.kind==='voice',live=stream(key);
 const list=rosterFor(key,entry),n=inCall(key)?list.length:entry?.count||0;
 const open=entry?.access?entry.access==='friends':r.friendsOpen===true;
 const unread=S.unread[key]||0;
 const show=live?'<span class="channel-live" aria-label="Идёт трансляция"><i class="hot"></i>Эфир</span>':'';
 const compactVoice=voice&&frMobile&&side;
 const seats=n?'<small class="seat-count" aria-label="В голосовом канале — '+n+' из 6">'+frIcon('friends',14)+n+'/6</small>':'';
 const status=(!voice?show:'')+mentionBadge(key)+(unread?unreadBadge30(unread):'')+(compactVoice&&n<6?seats:'');
 const edit=voice&&manageChat(r)?ib('channelAccess','Settings','Доступ к каналу',key,'channel-config',15):'';
 const quick=voice?ib('channelChat','MessageCircleMore','Открыть чат канала',key,'channel-chat',16).replace('<button ','<button data-id="G03.text" '):'';
 // Each owner sheet provides position, pinning and notifications.
 const move=canManageGroup(r.g);
 const config=edit||(!voice&&side&&move?ib('moveChannel','Settings','Настроить канал «'+r.name+'»',key,'channel-config',16):'');
 const alerts=config&&side?'':channelAlertButton(key,true);
 const options=config.replace('<button ','<button data-id="G02.options" ');
 const watch=voice&&live&&!inCall(key)?ib('room','MonitorPlay','Открыть показ без входа в разговор',key,'channel-watch',17):'';
 const jump=voice&&!inCall(key)?roleVoice30(r)?'join':'channelChat':'room';
 const title=jump==='channelChat'?'Открыть чат · Вход в голос ограничен ролью':jump==='join'?(n>=6?'Канал заполнен':('Войти в «'+r.name+'» '+(joinWithMic()?'с микрофоном':'без микрофона'))):r.name;
 const description=compactVoice?title+' · '+(open?'Открытый':'Закрытый')+' · занято '+n+' из 6':title;
 const grip=move&&(!side||voice&&(!edit||!frMobile));
 return '<div class="channel-item"><div class="row channelRow channel-row'+(on?' selected':'')+(chatStore.alertsMuted(key)?' is-muted':'')+'" data-channel-key="'+esc(key)+'"'+(move?' draggable="true"':'')+'>'+
  (grip?'<button type="button" class="channel-grip" '+act('moveChannel',key,'Переместить канал «'+r.name+'»')+'><i></i></button>':'')+
  '<button data-id="'+(voice?'G03.room':'G03.channel')+'" class="jump entry grow '+(side?'channel ':'')+(on?'active':'')+'" '+act(jump,key,description)+(on?' aria-current="page"':'')+'>'+
  icon(roomIcon(r),18)+'<span class="channel-summary"><span class="truncate">'+esc(r.name)+'</span>'+
  (status?'<span class="channel-flags">'+status+'</span>':'')+
  (compactVoice&&n<6?show:voice?'<span class="channel-meta">'+channelAccessLabel(open)+seats+show+'</span>':'')+
  '</span></button>'+watch+quick+options+alerts+'</div>'+occupantsHtml(list,inCall(key),key)+'</div>';
}
// Drag only a local, currently editable row. Neither file drops nor
// data from another window can select a channel or a destination group.
let channelDrag,channelDrop;
function clearChannelDrop(){
 if(channelDrop)channelDrop.removeAttribute('data-drop');
 channelDrop=null;
}
function endChannelDrag(){
 clearChannelDrop();
 channelDrag?.row.classList.remove('dragging');channelDrag=null;
}
listen(root,'dragstart',e=>{
 const row=e.target.closest('.channel-row[draggable=true]');
 if(!row||!e.dataTransfer)return;
 const key=row.dataset.channelKey,g=groups[rooms[key]?.g];
 if(!g?.channels.includes(key)||!canManageGroup(g.id))return e.preventDefault();
 hideTip();closePopup();
 channelDrag={key,g,row,version:g.version};
 e.dataTransfer.effectAllowed='move';
 e.dataTransfer.setData('application/x-frameroom-channel','move');
 row.classList.add('dragging');
});
function channelDropTarget(e){
 if(!channelDrag)return;
 const {g,key,row,version}=channelDrag,zone=e.target.closest('[data-category][data-group]');
 if(!row.isConnected||g.version!==version||!zone||zone.dataset.group!==String(g.id)||!canManageGroup(g.id))return;
 const category=zone.dataset.category,target=e.target.closest('.channel-item');
 const other=target?.querySelector('[data-channel-key]')?.dataset.channelKey;
 if(other===key)return;
 const siblings=channelSiblings(key,category);
 if(other&&siblings.includes(other)){
  const bounds=target.getBoundingClientRect(),after=e.clientY>=bounds.top+bounds.height/2;
  return {category,before:after?siblings[siblings.indexOf(other)+1]||'':other,node:target,edge:after?'after':'before'};
 }
 return {category,before:'',node:zone,edge:'inside'};
}
listen(root,'dragover',e=>{
 const place=channelDropTarget(e);
 if(!place)return clearChannelDrop();
 e.preventDefault();e.dataTransfer.dropEffect='move';
 if(channelDrop!==place.node)clearChannelDrop();
 channelDrop=place.node;channelDrop.dataset.drop=place.edge;
});
listen(root,'dragleave',e=>{
 if(channelDrop?.contains(e.target)&&!channelDrop.contains(e.relatedTarget))clearChannelDrop();
});
listen(root,'drop',e=>{
 if(!channelDrag)return;
 e.preventDefault();
 const {key}=channelDrag,place=channelDropTarget(e);
 endChannelDrag();
 if(!place)return;
 if(moveChannel(key,place.category,place.before))render();
 else toast('Не удалось переместить канал.');
});
listen(root,'dragend',endChannelDrag);
listen(window,'blur',endChannelDrag);
function friendsDirectory(side=false){
 const rooms=friendRooms().filter(c=>c.sid!==S.call?.sid);
 if(!rooms.length)return '';
 return '<section class="public-rooms '+(side?'in-tree':'')+'"><h2>Открыто у друзей</h2><div class="public-list">'+rooms.map(c=>{
  const i=byUid.get(c.id),full=c.count>=6;
  return '<div class="public-call"><div class="public-head">'+icon('Volume2',18)+
   '<span class="friend-info"><b class="truncate">'+esc(c.title)+'</b><small class="truncate">'+displayName(i)+' · '+c.count+'/6</small></span>'+
   '<button class="btn primary" '+act('joinFriend',i+'|'+c.sid)+' '+(full?'disabled':'')+'>'+(full?'Занято':'Войти')+'</button></div>'+
   occupantsHtml(rosterFor('',c))+'</div>';
 }).join('')+'</div></section>';
}
function channelAction(a,v,button){
 switch(a){
 case 'branchFold30':
  if(branchFolds30.has(v))branchFolds30.delete(v);else branchFolds30.add(v);
  render();$$('[data-do=branchFold30]').find(el=>el.dataset.val===v)?.focus({preventScroll:true});break;
 case 'branchSettings30':{
  const [id,kind]=v.split('|');
  if(!canManageGroup(+id)||!Object.hasOwn(formats,kind))break;
  const folded=branchFolds30.has(v);
  menu(button,option('branchFold30',folded?'Развернуть раздел':'Свернуть раздел',folded?'ChevronDown':'ChevronRight',v)+
   option('branchPlus30','Добавить канал','Plus',v)+option('newCategory','Новая категория','FolderPlus',id));break;
 }
 case 'branchPlus30':{
  const [id,f]=v.split('|');if(!canManageGroup(+id))break;
  editName('newchannel',+id);
  if(Object.hasOwn(formats,f))conversationAction('kind',f,button);
  else if($('#channelCategory'))$('#channelCategory').value=f;
  break;
 }
 case 'channelAlerts':showChannelAlerts(button,v);break;
 case 'groupAlerts':showGroupAlerts(button,+v);break;
 case 'pinChannel':case 'muteGroup':
 case 'setChannelAlerts':case 'snoozeChannel':updateChannelAlerts(button,a,v);break;
 case 'newCategory':categoryDialog(groups[+v]);break;
 case 'toggleCategory':{
  const [index,id]=v.split('|'),side=button.closest('.channels-tree');
  toggleCategory(groups[+index],id);render();
  $$('[data-do=toggleCategory]',$(side?'.channels-tree':'.channel-hub')||root).find(el=>el.dataset.val===v)?.focus({preventScroll:true});
  break;
 }
 case 'editCategory':case 'saveCategory':case 'deleteCategory':case 'confirmDeleteCategory':{
  const [index,id]=v.split('|'),g=groups[+index],current=g?.categories?.find(c=>c.id===id);
  if(!canManageGroup(+index)||id&&!current)break;
  if(a==='editCategory'){categoryDialog(g,id);break;}
  if(a==='deleteCategory'&&current){
   present('deleteCategory','Удалить категорию?','<p class="hint">Каналы из «'+esc(current.name)+
    '» останутся в группе без категории. Сообщения, настройки доступа и текущие разговоры сохранятся.</p>',
    actions('confirmDeleteCategory','Удалить',false,'close','halt'),'form-sheet');
   $('#submit',dialog).dataset.val=v;break;
  }
  const remove=a==='confirmDeleteCategory';
  if(S.dialog!==(remove?'deleteCategory':'category')||button!==$('#submit',dialog))break;
  const name=remove?null:chatStore.clean($('#categoryName',dialog).value,48);
  if(!remove&&(!name||button.disabled))break;
  if(updateCategory(g,id,name)){dismiss();render();}
  else toast('Не удалось изменить категорию. Проверьте название и права группы.');
  break;
 }
 case 'moveChannel':channelMoveDialog(v);break;
 case 'saveChannelMove':
  if(S.dialog!=='moveChannel'||button!==$('#submit',dialog))break;
  if(moveChannel(v,$('#channelDestination',dialog).value,$('#channelPosition',dialog).value)){dismiss();render();}
  else toast('Не удалось переместить канал.');
  break;
 case 'channelChat':
  if(rooms[v]?.kind==='voice'&&!rooms[v].guest)room(v,false,true);
  break;
 case 'toggleAccess':
  if(!dialog.contains(button)||!button.closest('.channel-access'))break;
  if(S.dialog==='newchannel'&&(!groups[dialogGroup]||!groupRoles30.isOwner(groups[dialogGroup])))break;
  channelPublic=!channelPublic;
  button.closest('.channel-access').outerHTML=accessChoice();
  const hint=$('#accessHint30',dialog);
  if(hint)hint.textContent=channelHint30();
  const summary=$('.creationAccess30 summary',dialog);
  if(summary)summary.textContent='Доступ · '+(channelPublic?'открытый':'закрытый');
  $('.channel-access .choice',dialog)?.focus({preventScroll:true});break;
 case 'configPin30':case 'configBell30':{
   if(!['channelAccess','moveChannel'].includes(S.dialog)||!canSetChannelAlerts(v)||$('#submit',dialog)?.dataset.val!==v)break;
   if(a==='configPin30'){
    const r=rooms[v];
    if(!chatStore.pinChannel(v,!r.pinnedChannel))return toast('Не удалось сохранить закрепление.'),true;
    button.innerHTML=frIcon('pin',16)+(r.pinnedChannel?'Открепить':'Закрепить у меня');render();
   }else{
    const list=$('#channelAlerts30',dialog);list.hidden=!list.hidden;
    list.innerHTML=list.hidden?'':channelAlertMenu(v);
    button.setAttribute('aria-expanded',String(!list.hidden));
   }
   break;
  }
 case 'channelAccess':{
  const r=rooms[v];if(r?.kind!=='voice'||!manageChat(r))break;
  channelPublic=!!r.friendsOpen;
  present('channelAccess',esc(r.name),'<div class="stack" data-zone="G02">'+
   channelPreferences30(v,r)+
   categorySelect(groups[r.g],'channelDestination',r.category)+'<label class="category-field">Положение<select id="channelPosition"></select></label>'+accessChoice(true)+
   '<small id="accessHint30" class="sub">'+channelHint30()+'</small></div>',
    actions('saveAccess','Сохранить'),'form-sheet detail30 channelConfig30');
  $('#channelDestination',dialog).dataset.id='G02.destination';
  $('#channelPosition',dialog).dataset.id='G02.position';
  $('#submit',dialog).dataset.id='G02.move';
  bindChannelPosition30(v);break;
 }
 case 'saveAccess':{
  const r=rooms[v];if(S.dialog!=='channelAccess'||r?.kind!=='voice'||!manageChat(r))break;
  const old=r.friendsOpen;r.friendsOpen=channelPublic;
  if(!moveChannel(v,$('#channelDestination',dialog).value,$('#channelPosition',dialog).value,true)){
    r.friendsOpen=old;toast('Не удалось сохранить настройки канала.');break;
   }
  dismiss();render();break;
 }
 case 'joinFriend':{
  const [index,sid]=v.split('|');
  const c=friendRooms().find(c=>c.id===people[+index]?.uid&&c.sid===sid);
  if(!c||c.count>=6)return toast('Канал уже закрыт или заполнен.'),true;
  const k='guest'+sid;
  rooms[k]={name:c.title,kind:'voice',people:[+index],messages:[],guest:{id:c.id,sid}};
  requestCall(k);break;
 }
 default:return false;
 }
 return true;
}
