// Conversation UI. Room indices are local and never used as wire identities.
let channelKind='text';
const recent=[];
const formats={
 text:['Hash','Текстовый','Сообщения, фото и файлы'],
 voice:['Volume2','Голосовой','Разговор, камера и показ экрана'],
 stream:['MonitorPlay','Трансляция','Показ экрана с чатом без звонка']
};
const symbols=['🔥','❤️','😂','👍','😍','👏','😮','💯','🙂','👌','🚀','👋','😅','👀','✨','🏁','💚','😎','🙌','🎉','🤔','🙏','💜','🎮','😊','🌿'];
const clockText=()=>new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});

function dm(id){
 const k='dm'+id;
 if(!people[id]||id===SELF)return '';
 rooms[k]??={name:people[id].display||people[id].name,kind:'direct',dm:id,people:[id],voice:[],messages:[]};
 return k;
}
function addGroupChat(name,ids,key='thread'+chatStore.nonce()){
 const members=[...new Set(ids)].filter(i=>i!==SELF);
 if(!members.length||members.some(i=>!friends.includes(i)))return '';
 const r=rooms[key]={name:chatStore.clean(name,48)||'Групповой чат',kind:'group',people:members,messages:[],voice:[]};
 if(!chatStore.sync(r)){delete rooms[key];return '';}
 promote(key);return key;
}
function groupMembers(id){return [...new Set([SELF,...(groups[id]?.members||[])])];}
function conversationMembers(r){return r.g!=null?groupMembers(r.g):[...r.people,SELF];}
function manageChat(r){
 const g=roleGroup30(r);
 return !!g&&groupRoles30.isOwner(g)&&chatStore.canManage(r);
}
const roleInvites30=g=>!!g&&groupRoles30.can(g,'inviteGroup');
function updateMembersForChat(r,ids){
 const g=roleGroup30(r);
 if(!g||!manageChat(r)||ids.includes(SELF)||ids.length>=chatStore.maxMembers)return false;
 const field=r.g!=null?'members':'people',old=g[field];
 if(ids.some(i=>!old.includes(i)&&!friends.includes(i)))return false;
 g[field]=ids;
 if(chatStore.sync(g))return true;
 g[field]=old;return false;
}
function changeChatName(){
 const r=here();if(!manageChat(r))return;
 const obj=r.g!=null?groups[r.g]:r;
 present('renameChat','Название группы','<label class="field"><input id="changeChatName" maxlength="48" aria-label="Название группы" value="'+esc(obj.name)+'"></label>',actions('saveChatName','Сохранить',false),'picker');
 $('#changeChatName')?.select();
}
function memberControls(r){
 const g=roleGroup30(r);
 if(!g)return '';
 const settings=r.kind==='group'?option('threadMembers30','Состав и настройки группы','UsersRound'):option('roleSettings30','Роли группы','Shield');
 return settings+(roleInvites30(g)?option('addMembers','Добавить участников','UserRoundPlus'):'')+
  (manageChat(r)?option('renameChat','Переименовать группу','Pencil'):'');
}
function membershipControls(r,ids){
 const g=roleGroup30(r);
 return ids.map(i=>'<div class="chat-member">'+personLine(i,'profile','',roleBadge30(g,i)||(i===SELF?'Вы':esc(people[i].status)))+
  (roleCanRemove30(g,i)?ib('removeChatMember','X','Исключить из группы',i):'')+'</div>').join('');
}
// A call can change the visible room while a picker or confirmation is open.
const memberActions30=new WeakMap();
function bindMemberAction30(button,r){
 const g=roleGroup30(r),version=g?.version;
 memberActions30.set(button,()=>here()===r&&roleGroup30(r)===g&&g?.version===version);
}
function roomIcon(r){return formats[r.kind]?.[0]||'MessagesSquare'}
function roomType(r){return formats[r.kind]?.[1]||'Чат'}
function isPrivate(){return here()?.g==null&&!here()?.guest}

function channelTypes(){
 return `<div class="type-list typeList">${Object.entries(formats).map(([key,[ic,label,sub]],i)=>`<button data-id="G02.kind.${i}" class="typePick type-row ${key===channelKind?'chosen':''}" ${act('kind',key)} aria-pressed="${key===channelKind}">${icon(ic,21)}<span class="friend-info"><b>${label}</b><small>${sub}</small></span>${icon('Check',18)}</button>`).join('')}${channelKind==='voice'&&groups[dialogGroup]&&groupRoles30.isOwner(groups[dialogGroup])?'<details class="creationAccess30"><summary>Доступ · '+(channelPublic?'открытый':'закрытый')+'</summary>'+accessChoice()+'</details>':''}</div>`
}
function startConversation(){
 if(!friends.length){toast('Добавьте друга для переписки.');return;}
 S.selected=new Set();
 present('compose','Новая беседа',`<div class="stack newConversation30" data-zone="G01"><div class="spread"><b id="composeCount30" aria-live="polite"></b>
  <button class="ico tiny" type="button" data-thread-search aria-label="Найти друга" aria-expanded="false" aria-controls="threadFilter30">${frIcon('search',18)}</button></div>
 <div class="new-thread-name"  hidden><label class="field">${icon('UsersRound',18)}<input id="threadName" placeholder="Название группового чата" aria-label="Название группового чата" maxlength="40"></label></div>
 <div id="threadFilter30" hidden>${queryField('Поиск друзей').replace(' autofocus','')}</div><div class="chips" id="chosenPeople"></div><div id="results" class="picker-list"></div></div>`,actions('makeThread','Открыть чат',true),'picker composePicker30');
 const search=$('[data-thread-search]',dialog),field=$('#threadFilter30',dialog);
 search.onclick=()=>{
  field.hidden=!field.hidden;search.setAttribute('aria-expanded',String(!field.hidden));
  if(!field.hidden)$('#query',field).focus();
  else{$('#query',field).value='';refreshCompose();}
 };
 $('#submit',dialog).dataset.id='G01.createNew';
 $('.cancelbtn',dialog).dataset.id='G01.cancel';
 refreshCompose();
}
function composeCount(){
 const n=S.selected.size;
 $('#composeCount30',dialog).textContent='Выбрано · '+n;
 for(const el of $$('#results [data-do=select]',dialog)){
  el.dataset.id='G01.choose';el.setAttribute('aria-pressed',String(S.selected.has(+el.dataset.val)));
 }
 $('#submit').disabled=!n;$('#submit').textContent=n<=1?'Открыть чат':'Создать чат · '+(n+1);
 $('.new-thread-name').hidden=n<2;
 $('#chosenPeople').innerHTML=[...S.selected].map(i=>`<button class="chip" ${act('removeChoice',i)}>${nameOf(i)}${icon('X',14)}</button>`).join('')
}
function refreshCompose(){$('#results').innerHTML=pickList($('#query').value,'compose');composeCount()}
function createConversation(){
 const ids=[...S.selected];if(!ids.length)return;
 const name=$('#threadName').value.trim()||ids.map(i=>people[i].name).join(', ');
 const key=ids.length>1?addGroupChat(name,ids):dm(ids[0]);
 if(!key)return;
 promote(key);room(key);chatStore.schedule();$('#compose')?.focus()
}
function saveDraft(el){
 mentions.edit(el);
 if((S.drafts[S.room]||'')!==el.value){S.drafts[S.room]=el.value;chatStore.schedule();}
 el.style.height='auto';el.style.height=Math.min(el.scrollHeight,108)+'px'
}
function cancelReply(){delete S.replies[S.room];chatStore.schedule();render();$('#compose')?.focus()}
function emojiPicker(button,to){
 const compose=to==='compose',primary=['👍','❤️','🔥','😊','🙌','🌿','🎉','👋'];
 const build=(e,i)=>`<button type="button" class="symbol secondary" ${i<8?'data-id="C03.em'+i+'"':''} ${act(compose?'insert':'react',compose?e:to+'|'+e)}>${e}</button>`;
 present('emoji30',compose?'Эмодзи':'Реакция',`<section class="stack" data-zone="C03">
  <div class="wrap emojiPages30" tabindex="0" aria-label="Эмодзи. Прокрутите для остальных вариантов">${primary.concat(symbols.filter(e=>!primary.includes(e))).map(build).join('')}</div>
  </section>`,'','form-sheet frEmoji30');
}
function toggleReaction(val){
 const [i,e]=val.split('|');chatStore.react(S.room,+i,e);
}
function findMessages(){
 const channel=here();
 present('findText','Поиск в беседе',`<section class="stack" data-zone="C02"><label>Поиск<input id="query" data-id="C02.search" placeholder="Текст или имя" autofocus autocomplete="off"></label><div id="results"></div></section>`,'','form-sheet frSearch30');
 const search=$('#query',dialog);
 const fill=()=>{
  const hits=[];
  for(const i of messageOrder30(channel.messages)){
   const m=channel.messages[i];
   const description=m.text||m.file?.name||m.offer?.name||m.transcript||(m.voice?'Голосовое сообщение':'Вложение');
   if(matches([description,m.file?.name||'',m.offer?.name||'',m.transcript||'',people[m.user]?.display],search.value))
    hits.push(`<button type="button" class="entry listline" data-id="C02.match" ${act('jumpMessage',i)}>${frIcon('chat',20)}
     <div class="grow"><b class="cut">${nameOf(m.user)} · ${messageClock30(m)}</b><small class="cut">${esc(description)}</small></div>${frIcon('next',17)}</button>`);
  }
  $('#results',dialog).innerHTML=hits.reverse().join('')||'<div class="note">Совпадений нет. Проверьте написание.</div>';
 };
 search.oninput=fill;fill();
}
function conversationAction(a,v,b){
 const i=+v;
 switch(a){
  case 'dm':if(!friends.includes(i))return true;room(dm(i));$('#compose')?.focus();break;
  case 'composeChat':startConversation();break;
  case 'makeThread':createConversation();break;
  case 'removeChoice':S.selected.delete(i);refreshCompose();break;
  case 'send':sendMessage();break;
  case 'reply':S.replies[S.room]=i;chatStore.schedule();render();$('#compose')?.focus();break;
  case 'cancelReply':cancelReply();break;
  case 'smile':emojiPicker(b,v);break;
  case 'insert':{
   if(S.dialog==='emoji30')dismiss();
   const e=$('#compose');
   if(!e)break;
   if(e.value.length-(e.selectionEnd-e.selectionStart)+v.length>e.maxLength){
    toast('Достигнута максимальная длина сообщения.');e.focus();break;
   }
   e.setRangeText(v,e.selectionStart,e.selectionEnd,'end');
   saveDraft(e);updateSend();e.focus();break;
  }
  case 'react':if(S.dialog==='emoji30')dismiss();toggleReaction(v);break;
  case 'findText':findMessages();break;
  case 'jumpMessage':{dismiss();if(hasSideChat()&&!mediaChat()){if(surfaceCall())S.callChat=true;else S.chat=true;render()}focusMessage30(i);break}

  case 'kind':channelKind=v;$('.type-list').outerHTML=channelTypes();$('.inputwrap .icon').outerHTML=icon(formats[v][0],18);$('#newName').focus();break;

  case 'roleSettings30':{
   const r=here(),g=roleGroup30(r);
   if(!g)break;
   const direct=r.g==null,key=direct?S.room:r.g;
   openRoles30(key,direct,()=>membership30(key,direct));break;
  }
  case 'members':{
   const r=here(),ids=conversationMembers(r),g=roleGroup30(r);
   const roles=g?`<button class="btn secondary" ${act('roleSettings30')}>${frIcon('shield',17)}Роли</button>`:'';
   const add=roleInvites30(g)?'<button class="btn primary" '+act('addMembers')+'>'+icon('UserRoundPlus',17)+'Добавить участников</button>':'';
   present('members','Участники · '+ids.length,'<div class="picker-list scroll">'+membershipControls(r,ids)+'</div>',roles+add,'picker');break;
  }
  case 'addMembers':{
   const r=here(),g=roleGroup30(r);
   if(!roleInvites30(g))break;
   S.selected=new Set();
   present('addMembers','Добавить участников','<p class="notice">Друзья получат базовую роль и увидят только новые сообщения'+(isPrivate()?'.':' во всех каналах этой группы.')+'</p>'+queryField('Найти друга')+'<div class="picker-list scroll" id="results">'+pickList('','addMembers')+'</div>',actions('saveMembers','Добавить',true),'picker');
   bindMemberAction30($('#submit',dialog),r);break;
  }
  case 'saveMembers':{
   const r=here(),g=roleGroup30(r),add=[...S.selected];
   if(S.dialog!=='addMembers'||!memberActions30.get(b)?.()||!roleInvites30(g)||!add.length||
    add.some(i=>!friends.includes(i)||r.people.includes(i))||
    !(manageChat(r)?updateMembersForChat(r,[...r.people,...add]):groupRoles30.invite(g,add))){
    toast('Проверьте список друзей и права. В группе до 32 участников.');break;
   }
   dismiss();render();toast(manageChat(r)?'Состав группы обновлён':'Добавляем участников');break;
  }
  case 'removeChatMember':{
   const r=here();
   if(!roleCanRemove30(roleGroup30(r),i)||!r.people.includes(i))break;
   present('removeChatMember','Исключить участника?','<p class="notice">'+nameOf(i)+' больше не получит новые сообщения этой группы.</p>',
    '<button class="btn primary" '+act('confirmRemoveMember',i)+'>Исключить</button>','picker');
   bindMemberAction30($('[data-do=confirmRemoveMember]',dialog),r);break;
  }
  case 'confirmRemoveMember':{
   const r=here(),g=roleGroup30(r);
   if(S.dialog!=='removeChatMember'||!memberActions30.get(b)?.()||!roleCanRemove30(g,i)||!r.people.includes(i)||
    !(manageChat(r)?updateMembersForChat(r,r.people.filter(id=>id!==i)):groupRoles30.exclude(g,i))){
    toast('Состав или права изменились. Откройте группу заново.');break;
   }
   dismiss();render();break;
  }
  case 'renameChat':changeChatName();break;
  case 'saveChatName':{
   const r=here(),name=chatStore.clean($('#changeChatName')?.value,48);
   if(!name||!manageChat(r))break;
   const obj=r.g!=null?groups[r.g]:r;obj.name=name;chatStore.sync(obj);
   dismiss();render();break;
  }
  default:return false;
 }
 return true;
}


// The membership editor always targets the group opened by the user, even
// while another conversation remains visible in the main pane.
function membership30(target,direct=false,draft=null){
 const r=direct?rooms[target]:groups[target];
 if(!r||r.retired||direct&&r.kind!=='group'||!groupRoles30.role(r,SELF))return;
 const owner=groupRoles30.isOwner(r),memberKey=direct?'people':'members',ids=(r[memberKey]||[]).filter(i=>i!==SELF);
 const signature=()=>JSON.stringify([r.version,r[memberKey]]),initial=signature();
 const valid=()=>!signal.aborted&&!r.retired&&(direct?rooms[target]:groups[target])===r&&owner===groupRoles30.isOwner(r)&&initial===signature();
 const names=users=>users.map(i=>`<option value="${i}" ${draft?.add===i?'selected':''}>${esc(people[i].display)}</option>`).join('');
 const available=friends.filter(i=>i!==SELF&&!ids.includes(i)&&people[i].uid);
 const add=ids.length+1>=chatStore.maxMembers?'<div class="note">Все 32 места заняты.</div>':available.length?
  `<label>Добавить друга<select data-id="G01.add"><option value="">Выберите друга</option>${names(available)}</select></label>
   ${owner?'':'<button class="btn primary" type="button" data-id="G01.invite" disabled>Добавить в группу</button>'}`:
  '<small class="sub">Нет друзей, которых можно добавить.</small>';
 const item=(id,action,sym,name,detail)=>`<button class="entry" data-id="${id}" ${act(action,target)}>${frIcon(sym,21)}<span class="grow"><b>${name}</b><small class="sub">${detail}</small></span>${frIcon('next',18)}</button>`;
 const content=`<section class="stack" data-zone="G01">
 <button type="button" class="entry roleEntry30" data-id="G07.open">${frIcon('shield',21)}
  <span class="grow"><b>Роли группы</b><small class="sub">${owner?'Права, цвета и назначения':'Ваша роль · '+esc(groupRoles30.role(r,SELF).name)}</small></span>${frIcon('next',18)}</button>
 ${owner?`<label>Название<input data-id="G01.rename" maxlength="48" value="${esc(draft?.name??r.name)}"></label>`:''}
 ${roleInvites30(r)?`<div class="roleInvite30">${add}<small class="sub">Новые участники получат базовую роль и увидят сообщения с момента входа.</small></div>`:''}
 <h3>Участники · ${ids.length+1}</h3>
 ${[SELF,...ids].map(i=>`<div class="row">${ava(i,32,true)}<div class="grow"><b class="cut">${displayName(i)}${i===SELF?' · вы':''}</b>${roleBadge30(r,i)}</div>
 ${roleCanRemove30(r,i)?`<button type="button" class="secondary" data-id="G01.exclude" data-exclude="${i}">Исключить</button>`:''}</div>`).join('')}
 ${!direct&&canMuteGroup(r)?item('G06.group','groupAlerts30','bell','Тишина в группе','Имеет приоритет над каналами'):''}
 ${!direct&&canManageGroup(r.id)?item('G02.tree','newchannel','group','Создать канал','Текст, голос или трансляция'):''}
 <small role="alert" hidden></small></section>`;
 present('membership30','Участники · '+esc(r.name),content,
  owner?`<button class="btn secondary" data-id="G01.cancel" ${act('close')}>Отмена</button><button type="button" class="btn primary" id="submit" data-id="G01.save">Сохранить</button>`:'','form-sheet frGroup30');
 const field=$('[data-id="G01.rename"]',dialog),addFriend=$('[data-id="G01.add"]',dialog);
 const error=msg=>{const e=$('[role=alert]',dialog);e.hidden=false;e.textContent=msg;e.scrollIntoView({block:'nearest'});};
 const entry=()=>({name:field?.value,add:addFriend?.value?Number(addFriend.value):null});
 const save=(name,list)=>{
  if(!valid()||!owner)return false;
  const oldName=r.name,oldMembers=r[memberKey];
  r.name=name;r[memberKey]=list;
  if(chatStore.sync(r))return true;
  r.name=oldName;r[memberKey]=oldMembers;return false;
 };
 $('[data-id="G07.open"]',dialog).onclick=()=>{
  const pending=entry();
  openRoles30(target,direct,()=>membership30(target,direct,pending));
 };
 if(!owner&&addFriend){
  const invite=$('[data-id="G01.invite"]',dialog);
  addFriend.onchange=()=>{invite.disabled=!addFriend.value;};addFriend.onchange();
  invite.onclick=()=>{
   const id=entry().add;
   if(!valid()||!roleInvites30(r)||!available.includes(id)||!friends.includes(id)||!groupRoles30.invite(r,[id]))
    return error('Проверьте состав группы, права и выбранного друга.');
   dismiss();render();toast('Добавляем участника');
  };
 }
 if(owner)$('#submit',dialog).onclick=()=>{
  if(!field.isConnected||S.dialog!=='membership30')return;
  const values=entry(),name=chatStore.clean(values.name,48);
  if(!name){error('Введите название.');field.focus();return;}
  if(values.add!=null&&(!available.includes(values.add)||!friends.includes(values.add)))return error('Выберите друга заново.');
  if(!save(name,values.add==null?ids:[...ids,values.add]))return error('Проверьте состав группы и откройте настройки заново.');
  dismiss();render();toast(values.add==null?'Изменения сохранены':'Состав обновлён');
 };
 for(const btn of $$('[data-exclude]',dialog))btn.onclick=()=>{
  if(!valid())return error('Состав изменился. Откройте настройки заново.');
  const id=Number(btn.dataset.exclude),pending=entry();
  if(!ids.includes(id)||!roleCanRemove30(r,id))return;
  present('confirmExclude30','Исключить участника?',`<div class="note">${displayName(id)} потеряет доступ к новым сообщениям.</div>`,
   '<button type="button" class="btn secondary" data-id="G01.cancel">Отмена</button><button class="btn red" type="button" data-id="G01.confirm">Исключить</button>','form-sheet');
  $('[data-id="G01.cancel"]',dialog).onclick=()=>membership30(target,direct,pending);
  $('[data-id="G01.confirm"]',dialog).onclick=()=>{
   if(S.dialog!=='confirmExclude30')return;
   if(!valid()||!roleCanRemove30(r,id)||!(owner?save(r.name,ids.filter(i=>i!==id)):groupRoles30.exclude(r,id))){
    dismiss();toast('Состав изменился. Откройте настройки заново.');return;
   }
   if(owner){render();membership30(target,direct,pending);}
   else{dismiss();render();toast('Исключаем участника');}
  };
 };
}
function newGroup30(){
 const choices=friends.filter(id=>id!==SELF&&people[id].uid);
 const rows=choices.map(id=>`<button class="entry" type="button" data-id="G01.choose" data-person="${id}" aria-pressed="false">
  ${ava(id,32,true)}<div class="grow"><b class="cut">${displayName(id)}</b><small class="sub">${esc(people[id].status)}</small></div>
  <span class="frGroupCheck30">${frIcon('done',18)}</span></button>`).join('');
 present('newgroup','Новая группа',`<section class="stack" data-zone="G01">
  <label>Название<input id="newName" data-id="G01.name" autofocus maxlength="28" autocomplete="off"></label>
  <small id="validation" role="alert"></small><h3 data-selected-count>Выбрано · 0</h3>
  ${rows||'<small class="sub">Друзей можно добавить после создания группы.</small>'}</section>`,
  actions('saveName','Создать группу',true).replace('id="submit"','id="submit" data-id="G01.createNew"'),'form-sheet frGroup30');
 const buttons=$$('[data-person]',dialog);
 for(const button of buttons)button.onclick=()=>{
  const selected=button.getAttribute('aria-pressed')==='true';
  button.setAttribute('aria-pressed',String(!selected));
  const count=buttons.filter(b=>b.getAttribute('aria-pressed')==='true').length;
  $('[data-selected-count]',dialog).textContent='Выбрано · '+count;
  for(const b of buttons)b.disabled=count>=chatStore.maxMembers-1&&b.getAttribute('aria-pressed')!=='true';
 };
}
