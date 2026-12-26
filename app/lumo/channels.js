// Presence is transient. Only the group owner may forward a channel
// announcement between two members who do not share a friendship link.
const forwarded=new Map(),viaGroup=new Map();
const activeChannels=()=>api.voice()?.state().channels||[];
const friendRooms=()=>activeChannels().filter(c=>c.access==='friends'&&!c.roomKey);
function distributePresence(){
 const now=new Map();
 for(const c of activeChannels()){
  if(!c.roomKey||!c.access)continue;
  const key=chatLookup(c.roomKey),r=rooms[key];
  if(r?.kind!=='voice'||!manageChat(r)||!voiceUids(key).includes(c.id))continue;
  for(const i of r.people){
   const to=people[i]?.uid;
   if(to===c.id||!online(i)||!friends.includes(i))continue;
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
  if(!now.has(id)&&online(byUid.get(to)))api.send(to,{op:'channelPresence',a:entry.a,host:entry.host,sid:entry.sid,count:0});
 }
 forwarded.clear();
 for(const [id,record] of now)forwarded.set(id,record);
 for(const [key,c] of viaGroup){
  if(!online(byUid.get(c.owner))||c.roomKey!==chatAddress(key)||!voiceUids(key).includes(c.id))viaGroup.delete(key);
 }
}
function receivePresence(from,b){
 const key=chatLookup(b.a),r=rooms[key];
 if(r?.kind!=='voice'||groups[r.g]?.owner!==from||!online(byUid.get(from))||
    b.host===from||!voiceUids(key).includes(b.host)||!Number.isInteger(b.count)||b.count<0||b.count>6||
    typeof b.sid!=='string'||!/^[a-f0-9]{32}$/.test(b.sid))return;
 if(!b.count){
  if(viaGroup.get(key)?.sid===b.sid&&viaGroup.get(key)?.id===b.host)viaGroup.delete(key);
 }else{
  const occupants=Array.isArray(b.occupants)&&b.occupants.length===b.count?b.occupants.map(p=>({
   id:voiceUids(key).includes(p?.id)?p.id:'',name:chatStore.clean(p?.name,32)||'Участник',
   face:Number.isInteger(p?.face)&&p.face>=0&&p.face<16?p.face:3
  })):undefined;
  viaGroup.set(key,{owner:from,id:b.host,sid:b.sid,roomKey:b.a,title:r.name,via:true,occupants,
   count:b.count,access:r.friendsOpen&&b.access==='friends'?'friends':'group'});
 }
 if(!host.hidden)queueVoiceRender();
}
function findChannel(key){
 const r=rooms[key];
 if(r?.kind!=='voice')return null;
 if(r.guest)return friendRooms().find(c=>c.sid===r.guest.sid&&c.id===r.guest.id);
 const address=chatAddress(key);
 if(!address)return null;
 const ids=voiceUids(key);
 const direct=activeChannels().find(c=>c.roomKey===address&&ids.includes(c.id));
 const relayed=viaGroup.get(key);
 return direct||(relayed&&ids.includes(relayed.id)&&online(byUid.get(relayed.owner))?relayed:null);
}
function rosterFor(key,entry=findChannel(key)){
 if(inCall(key))return [SELF,...S.call.others.filter(i=>voicePeer(i)?.phase==='active')].map(i=>({
  i,name:people[i].display,muted:voiceMuted(i),speaking:voicePeer(i)?.speaking
 }));
 if(!entry)return [];
 const members=key?voiceUids(key):[];
 return (entry.occupants||[entry]).map((p,n)=>{
  const i=byUid.get(!n?entry.id:members.includes(p.id)?p.id:'');
  return {i,name:people[i]?.display||p.name||'Участник',face:p.face};
 });
}
function channelFace(p,size){
 return p.i!=null?ava(p.i,size):'<span class="avatar" style="--size:'+size+'px"><img alt="" src="'+esc(ASSETS['face-'+(p.face??3)])+'"></span>';
}
function occupantsHtml(list,local=false){
 if(!list.length)return '';
 return '<div class="channel-people" aria-label="В разговоре">'+list.map(p=>{
  const tag=p.i!=null?'button':'span';
  return '<'+tag+' class="channel-person" '+(p.i!=null?participantTrigger(p.i,local?'seated':'channel')+(local?' data-seated="'+p.i+'"':''):'')+'>'+
   channelFace(p,23)+'<span class="truncate">'+esc(p.name)+'</span>'+
   (p.muted?icon('MicOff',14):'')+(local?participantMutedIcon(p.i):'')+'</'+tag+'>';
 }).join('')+'</div>';
}
let channelPublic=false;
function accessChoice(){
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
function channelSections(g,side){
 const sections=[['text','Текстовые каналы'],['voice','Голосовые каналы'],['stream','Трансляции']];
 return sections.map(([kind,label])=>{
  const ids=g.channels.filter(k=>rooms[k]?.kind===kind);
  if(!ids.length)return '';
  return '<section class="channel-section '+kind+'" aria-label="'+label+'"><h4>'+label+'</h4>'+
   ids.map(k=>channelRow(k,side)).join('')+'</section>';
 }).join('');
}
function channelRow(key,side){
 const r=rooms[key],on=roomOpen()&&S.room===key;
 const entry=findChannel(key),voice=r.kind==='voice',live=stream(key);
 const list=rosterFor(key,entry),n=inCall(key)?list.length:entry?.count||0;
 const open=entry?.access?entry.access==='friends':r.friendsOpen===true;
 const unread=S.unread[key]||0;
 const status=(live?'<i class="hot"></i>':'')+mentionBadge(key)+
  (unread?'<span class="channel-unread" aria-label="Непрочитанных сообщений: '+unread+'">'+(unread>99?'99+':unread)+'</span>':'');
 const edit=voice&&manageChat(r)?ib('channelAccess','Settings','Доступ к каналу',key,'channel-config',15):'';
 const quick=voice?ib('channelChat','MessageCircleMore','Открыть чат канала',key,'channel-chat',16):'';
 const watch=voice&&live&&!inCall(key)?ib('room','MonitorPlay','Открыть показ без входа в разговор',key,'channel-watch',17):'';
 const jump=voice&&!inCall(key)?'join':'room';
 const title=jump==='join'?(n>=6?'Канал заполнен':('Войти в «'+r.name+'» с выключенным микрофоном')):r.name;
 return '<div class="channel-item"><div class="channel-row">'+
  '<button class="jump '+(side?'channel ':'')+(on?'active':'')+'" '+act(jump,key,title)+(on?' aria-current="page"':'')+'>'+
  icon(roomIcon(r),18)+'<span class="channel-summary"><span class="truncate">'+esc(r.name)+'</span>'+
  (voice?'<span class="channel-meta">'+channelAccessLabel(open)+(n?'<small class="seat-count">'+n+'/6</small>':'')+'</span>':'')+
  '</span>'+status+
  '</button>'+watch+quick+edit+'</div>'+occupantsHtml(list,inCall(key))+'</div>';
}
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
 case 'channelChat':
  if(rooms[v]?.kind==='voice'&&!rooms[v].guest)room(v,false,true);
  break;
 case 'toggleAccess':
  channelPublic=!channelPublic;
  button.closest('.channel-access').outerHTML=accessChoice();
  $('.channel-access .choice',dialog)?.focus({preventScroll:true});break;
 case 'channelAccess':{
  const r=rooms[v];if(r?.kind!=='voice'||!manageChat(r))break;
  channelPublic=!!r.friendsOpen;
  present('channelAccess','Доступ к каналу',`<h3 class="truncate">${esc(r.name)}</h3>`+accessChoice()+
   '<p class="hint">Переписка доступна только группе. Смена доступа влияет на новые входы. Участники текущего разговора останутся в нём.</p>',
    actions('saveAccess','Сохранить'),'form-sheet');
  $('#submit',dialog).dataset.val=v;break;
 }
 case 'saveAccess':{
  const r=rooms[v];if(S.dialog!=='channelAccess'||r?.kind!=='voice'||!manageChat(r))break;
  const old=r.friendsOpen;r.friendsOpen=channelPublic;
  if(!syncGroup(r.g)){r.friendsOpen=old;break;}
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
