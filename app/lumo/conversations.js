// Conversation UI. Room indices are local and never used as wire identities.
let channelKind='text';
const recent=[];
const formats={
 text:['Hash','Текстовый','Сообщения, фото и файлы'],
 voice:['Volume2','Голосовой','Разговор, камера и показ экрана'],
 stream:['MonitorPlay','Трансляция','Показ экрана с чатом без звонка']
};
const symbols=['🔥','❤️','😂','👍','😍','👏','😮','💯','🙂','👌','🚀','👋','😅','👀','✨','🏁','💚','😎','🙌','🎉','🤔','🙏','💜','🎮'];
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
function manageChat(r){return !!r&&r.kind!=='direct'&&chatStore.canManage(r);}
function updateMembersForChat(r,ids){
 if(!manageChat(r)||ids.some(i=>!friends.includes(i)||i===SELF)||ids.length>=chatStore.maxMembers)return false;
 const obj=r.g!=null?groups[r.g]:r,field=r.g!=null?'members':'people';
 const old=obj[field];obj[field]=ids;
 if(chatStore.sync(obj))return true;
 obj[field]=old;return false;
}
function changeChatName(){
 const r=here();if(!manageChat(r))return;
 const obj=r.g!=null?groups[r.g]:r;
 present('renameChat','Название группы','<label class="field"><input id="changeChatName" maxlength="48" aria-label="Название группы" value="'+esc(obj.name)+'"></label>',actions('saveChatName','Сохранить',false),'picker');
 $('#changeChatName')?.select();
}
function memberControls(r){
 if(!manageChat(r))return '';
 return option('addMembers','Добавить участников','UserRoundPlus')+option('renameChat','Переименовать группу','Pencil');
}
function membershipControls(r,ids){
 return ids.map(i=>'<div class="chat-member">'+personLine(i,'profile','',i===SELF?'Вы':people[i].status)+
  (i!==SELF&&manageChat(r)?ib('removeChatMember','X','Исключить из группы',i):'')+'</div>').join('');
}
function roomIcon(r){return formats[r.kind]?.[0]||'MessagesSquare'}
function roomType(r){return formats[r.kind]?.[1]||'Чат'}
function isPrivate(){return here()?.g==null&&!here()?.guest}

function channelTypes(){
 return `<div class="type-list">${Object.entries(formats).map(([key,[ic,label,sub]])=>`<button class="type-row ${key===channelKind?'chosen':''}" ${act('kind',key)} aria-pressed="${key===channelKind}">${icon(ic,21)}<span class="friend-info"><b>${label}</b><small>${sub}</small></span>${icon('Check',18)}</button>`).join('')}${channelKind==='voice'?accessChoice():''}</div>`
}
function startConversation(){
 if(!friends.length){toast('Добавьте друга для переписки.');return;}
 S.selected=new Set();
 present('compose','Новый чат',`<div class="new-thread-name" hidden><label class="field">${icon('UsersRound',18)}<input id="threadName" placeholder="Название группового чата" aria-label="Название группового чата" maxlength="40"></label></div>
 ${queryField('Выберите одного или нескольких друзей')}<div class="chips" id="chosenPeople"></div><div id="results" class="picker-list scroll"></div>`,actions('makeThread','Открыть чат',true),'picker');
 refreshCompose()
}
function composeCount(){
 const n=S.selected.size;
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
 menu(button,`<div class="symbols">${symbols.map(e=>`<button class="symbol" ${act(to==='compose'?'insert':'react',to==='compose'?e:to+'|'+e)}>${e}</button>`).join('')}</div>`)
}

function toggleReaction(val){
 const [i,e]=val.split('|');chatStore.react(S.room,+i,e);
}
function findMessages(){
 present('findText','Поиск по сообщениям',queryField('Текст или имя')+'<div class="picker-list scroll" id="results"></div>','','picker');
 const search=$('#query');
 const fill=()=>{$('#results').innerHTML=here().messages.map((m,i)=>matches([m.text,m.file?.name||'',m.transcript||'',people[m.user].display],search.value)?`<button class="listline" ${act('jumpMessage',i)}>${ava(m.user,33)}<span class="friend-info"><b>${nameOf(m.user)} · ${esc(m.time)}</b><small class="truncate">${esc(m.text||m.file?.name)}</small></span></button>`:'').reverse().join('')||empty('Совпадений нет','Проверьте текст запроса.')};
 search.oninput=fill;fill()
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
   const e=$('#compose');
   if(!e)break;
   if(e.value.length-(e.selectionEnd-e.selectionStart)+v.length>e.maxLength){
    toast('Достигнута максимальная длина сообщения.');e.focus();break;
   }
   e.setRangeText(v,e.selectionStart,e.selectionEnd,'end');
   saveDraft(e);updateSend();e.focus();break;
  }
  case 'react':toggleReaction(v);break;
  case 'findText':findMessages();break;
  case 'jumpMessage':{dismiss();if(hasSideChat()&&!mediaChat()){if(surfaceCall())S.callChat=true;else S.chat=true;render()}const el=$('#m-'+i);el?.scrollIntoView({block:'center',behavior:'instant'});el?.classList.add('flash');setTimeout(()=>el?.classList.remove('flash'),1300);break}

  case 'kind':channelKind=v;$('.type-list').outerHTML=channelTypes();$('.inputwrap .icon').outerHTML=icon(formats[v][0],18);$('#newName').focus();break;

  case 'members':{
   const r=here(),ids=conversationMembers(r);
   present('members','Участники · '+ids.length,'<div class="picker-list scroll">'+membershipControls(r,ids)+'</div>',
    manageChat(r)?'<button class="btn primary" '+act('addMembers')+'>'+icon('UserRoundPlus',17)+'Добавить участников</button>':'','picker');break;
  }
  case 'addMembers':{
   if(!manageChat(here()))break;
   S.selected=new Set();
   present('addMembers','Добавить участников','<p class="notice">Новые участники получат только последующие сообщения'+(isPrivate()?'.':' во всех каналах этой группы.')+'</p>'+queryField('Найти друга')+'<div class="picker-list scroll" id="results">'+pickList('','addMembers')+'</div>',actions('saveMembers','Добавить',true),'picker');break;
  }
  case 'saveMembers':{
   if(!updateMembersForChat(here(),[...new Set([...here().people,...S.selected])])){toast('Проверьте список друзей. В группе до 32 участников.');break;}
   dismiss();render();toast('Состав группы обновлён');break;
  }
  case 'removeChatMember':{
   if(!manageChat(here())||!here().people.includes(i))break;
   present('removeChatMember','Исключить участника?','<p class="notice">'+nameOf(i)+' больше не получит новые сообщения этой группы.</p>',
    '<button class="btn primary" '+act('confirmRemoveMember',i)+'>Исключить</button>','picker');break;
  }
  case 'confirmRemoveMember':{
   if(updateMembersForChat(here(),here().people.filter(id=>id!==i))){dismiss();render();}
   break;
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
