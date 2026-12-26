let dialogGroup,valid,toastTimer;
function present(key,title,content,foot='',cls='',back=''){
 hideTip();closePopup();
 S.dialog=key;
 dialog.className='sheet '+cls;
 dialog.innerHTML=`<header class="sheet-heading">${back?ib(back,'ArrowLeft','Назад'):''}<h2 id="dialogTitle">${title}</h2><span class="grow"></span>${ib('close','X','Закрыть','','close-dialog',21)}</header><div class="sheet-content scroll">${content}</div>${foot?`<footer class="sheet-foot">${foot}</footer>`:''}`;
 applyStyles(dialog);
 if(!dialog.open)dialog.showModal();
 const inp=$('[autofocus]',dialog);
 if(inp)inp.focus({preventScroll:true});else {dialog.tabIndex=-1;dialog.focus({preventScroll:true})}
}
function dismiss(){
 if(S.dialog){voiceDismiss();cancelShareDialog();}
 if(dialog.open)dialog.close();S.dialog=null;hideTip();
}
function actions(action,label,disabled=false,cancel='close',cl='primary',extra=''){
 return `${extra}<span class="grow"></span><button class="btn cancelbtn" ${act(cancel)}>Отмена</button><button class="btn ${cl}" id="submit" ${act(action)} ${disabled?'disabled':''}>${label}</button>`;
}
function toast(message){
 const e=$('#toast');clearTimeout(toastTimer);
 e.textContent=message;e.classList.add('visible');
 toastTimer=setTimeout(()=>e.classList.remove('visible'),2600)
}

function queryField(label='Поиск'){
 return `<label class="field">${icon('Search',18)}<input id="query" type="text" autofocus placeholder="${label}" aria-label="${label}" maxlength="60" autocomplete="off"></label>`;
}
function pickList(q='',key=S.dialog){
 const skip=key==='addMembers'?(isPrivate()?here().people:groupMembers(here().g)):key==='invite'?[...audience(),stream()?.host]:[];
 return friends.filter(id=>matches([people[id].display,people[id].tag],q)&&!skip.includes(id)).map(id=>personLine(id,'select',selectLine(id,S.selected.has(id)),people[id].status)).join('')||empty('Никого не нашли','Проверьте имя или попробуйте другое.');
}
function channelResults(q='',a='room',group=null){
 return groups.filter(g=>group==null||group===g.id).flatMap(g=>g.channels.filter(k=>matches([g.name,rooms[k].name],q)).map(k=>roomLine(k,a,a==='target'?draft.room===k:S.room===k))).join('')||empty('Каналов не нашлось','Попробуйте другое название.');
}
function searchAll(q=''){
 const ps=friends.filter(i=>matches([people[i].display,people[i].tag],q));
 const chats=recent.filter(k=>matches([rooms[k].name],q));
 return `${chats.length?' <h3 class="smallcap">Чаты</h3>'+chats.map(k=>roomLine(k,'room')).join(''):''}<h3 class="smallcap">Каналы</h3>${channelResults(q)}${ps.length?`<h3 class="smallcap">Друзья</h3>${ps.map(i=>personLine(i,'profile',icon('ChevronRight',17))).join('')}`:''}`;
}
function selectionCount(){
 if(S.dialog==='compose'){composeCount();return}
 const count=S.selected.size,b=$('#submit',dialog);if(!b)return;
 b.disabled=!count;b.textContent=(S.dialog==='tofriends'?'Выбрать':S.dialog==='addMembers'?'Добавить':'Пригласить')+(count?' · '+count:'');
}
function editName(key,g=0){
 if(key==='newchannel'&&!canManageGroup(g))return toast('Каналы создаёт владелец группы.');
 dialogGroup=g;channelKind='text';
 const group=key==='newgroup',friend=key==='addfriend';
 const txt=group?'Название группы':friend?'Код друга':'Название канала',title=group?'Создать группу':friend?'Добавить друга':'Создать канал';
 const desc=group?'В новой группе появится текстовый канал «Общий».':friend?'Попросите друга открыть свой профиль в FrameRoom и скопировать код.':'Группа «'+groupName(g)+'»';
 present(key,title,`<p class="hint">${desc}</p>${friend?`<button class="my-code" ${act('copyCode')}>${icon('Copy',16)} Мой код <b>${codeOf(people[SELF].uid)}</b></button>`:''}${key==='newchannel'?channelTypes():''}<label class="inputwrap">${txt}<span class="field">${icon(group?'UsersRound':friend?'AtSign':'Hash',18)}<input id="newName" placeholder="${group?'Например, Клуб друзей':friend?'Код из 32 символов':'Например, Вечерние игры'}" autofocus maxlength="${friend?70:28}" autocomplete="off"></span></label><small id="validation" role="alert"></small>`,actions('saveName',friend?'Отправить заявку':'Создать',true),'form-sheet');
}
function validate(){
 const k=S.dialog,v=$('#newName').value.trim(), same=name=>name.toLowerCase()===v.toLowerCase();
 let err='';
 if(k==='addfriend'){
 const id=v.toLowerCase().replace(/[\s-]/g,'');
 if(!/^[a-f0-9]{32}$/.test(id))err='Проверьте код. В нём должно быть 32 символа.';
 else if(people[SELF].uid===id)err='Это ваш профиль.';
 else if(friends.some(i=>people[i].uid===id))err='Этот человек уже в друзьях.';
 else if(S.invitations.some(i=>people[i].uid===id))err='Проверьте вкладку «Заявки».';
 }else if(k==='newgroup'?groups.some(g=>same(g.name)):groups[dialogGroup].channels.some(c=>same(rooms[c].name)))err='Это название уже занято.';
 $('#validation').textContent=v?err:'';
 valid=!!v&&!err;$('#submit').disabled=!valid;return valid;
}


function create(){
 if(!validate())return;
 const v=$('#newName').value.trim(),key=S.dialog;
 if(key==='addfriend'){
  dismiss();api.request(v);navigate('friends');S.filter='sent';render();return;
 }
 const k='channel'+crypto.randomUUID().replaceAll('-',''),g=key==='newgroup'?groups.length:dialogGroup;
 if(key==='newgroup')groups.push({id:g,name:v,members:[],channels:[]});
 if(!canManageGroup(g))return;
 groups[g].channels.push(k);
 rooms[k]={name:key==='newgroup'?'Общий':v,g,kind:key==='newgroup'?'text':channelKind,people:[],voice:[],messages:[]};
 if(!syncGroup(g)){groups[g].channels.pop();delete rooms[k];if(key==='newgroup')groups.pop();return;}
 dismiss();room(k);toast(key==='newgroup'?'Группа создана':'Канал создан');
}
let editFace=3;
function editIdentity(){
 const p=people[SELF],existing=!!p.uid;editFace=p.face;
 present('identity',existing?'Изменить профиль':'Создать профиль',
 `<div class="faces">${Array.from({length:16},(_,n)=>`<button ${act('avatar',n)} aria-pressed="${editFace===n}" aria-label="Аватар ${n+1}"><img alt="" src="${ASSETS['face-'+n]}"></button>`).join('')}</div>
 <label class="inputwrap">Ваше имя<span class="field">${icon('UserRound',18)}<input id="nickname" maxlength="24" autofocus value="${existing?esc(p.name):''}" placeholder="Имя в FrameRoom"></span></label>
 <p class="hint">Профиль и история хранятся на этом компьютере. При прямом соединении собеседники могут видеть ваш IP-адрес.</p>`,
 actions('saveIdentity',existing?'Сохранить':'Создать профиль',!existing),'form-sheet')
}
async function saveIdentity(){
 const n=$('#nickname')?.value.trim();if(!n)return;
 if(people[SELF].uid){if(api.rename(n,editFace))dismiss();return;}
 $('#submit').disabled=true;
 await api.create(n,editFace);
 if(!signal.aborted){$('#submit').disabled=false;toast('Не удалось создать профиль. Проверьте хранилище.');}
}
async function copyCode(){
 const code=codeOf(people[SELF].uid);
 try{await navigator.clipboard.writeText(code);toast('Код скопирован')}
 catch{present('code','Мой код',`<label class="field"><input readonly value="${code}" autofocus></label>`,'','form-sheet');$('input',dialog).select()}
}
function showProfile(id){
 const p=people[id];if(!p)return;
 if(!people[SELF].uid)return editIdentity();
 if(id!==SELF&&!friends.includes(id)){
  return present('guest','Участник',`<div class="profile-view">${ava(id,88)}<h2>${displayName(id)}</h2><small>Нет в списке друзей</small></div>`,'','form-sheet');
 }
 if(id===SELF){
  present('profile','Мой профиль',`<div class="profile-view">${ava(id,88,true)}<h2>${displayName(id)}</h2><small>${note(id)}</small></div>
  <button class="my-code" ${act('copyCode')}>${icon('Copy',16)}${codeOf(p.uid)}</button>
  <div class="profile-buttons"><button class="btn quiet" ${act('setup')}>Изменить профиль</button><button class="btn primary" ${act('settings')}>Настройки</button></div>`,'','form-sheet');return;
 }
 const key=Object.keys(rooms).find(k=>stream(k)?.host===id);
 present('profile',id===SELF?'Мой профиль':'Профиль',`<div class="profile-view">${ava(id,88,true)}<h2>${displayName(id)}</h2><small>@${esc(people[id].tag)} · ${note(id)}</small></div>
 ${key?`<button class="profile-live" ${act('room',key)}>${icon('Radio',18)}Смотреть трансляцию ${icon('ChevronRight',16)}</button>`:''}
 <div class="profile-buttons">${id!==SELF?`<button class="btn quiet" ${act('dm',id)}>${icon('MessageSquare',17)}Написать</button><button class="btn quiet" ${act('dial',id)}>${icon('Phone',17)}Позвонить</button><button class="btn primary" ${act("video",dm(id))}>${icon("Video",17)}Видео</button>`:''}</div><div class="profile-buttons">${id===SELF?`<button class="btn quiet" ${act('settings')}>${icon('Settings',18)}Настройки</button>`:S.share?`<button class="btn primary" ${act('inviteOne',id)}>${icon('UserRoundPlus',18)}Пригласить</button>`:`<button class="btn quiet" ${act('site',id)}>${icon('Globe',18)}Показать сайт</button><button class="btn quiet" ${act('share',id)}>${icon('ScreenShare',19)}Показать экран</button>`}</div><button class="btn danger-link" ${act('removeFriend',id)}>Удалить из друзей</button>`,'','form-sheet');
}

function preferenceButton(id,label,ic='Settings'){
 return `<button class="choice" ${act('legacy',id)}>${icon(ic,19)}<b class="grow">${label}</b>${icon('ChevronRight',16)}</button>`;
}
function settings(){
 present('settings','Настройки',`<div class="options">
 <label class="quality-choice">Качество показа <select id="defaultQuality">${qualities.slice(1).map((q,i)=>`<option value="${i+1}" ${i+1===S.defaultQuality?'selected':''}>${q}</option>`).join('')}</select></label>
 ${compactRadio('VolumeX','Начинать без звука','Звук можно включить при выборе источника',S.hideSound,'hideSound')}
 ${people[SELF].uid?`<button class="choice" ${act('soundSettings')}>${icon('Headphones',20)}<b class="grow">Голос и устройства</b>${icon('ChevronRight',16)}</button>`:''}
 ${preferenceButton('safeBtn','Безопасность и доступ','ShieldCheck')}
 ${preferenceButton('prefsBtn','Дополнительные настройки FrameRoom')}
 ${['updatesButton','showPhone','desktopTray'].map((id,i)=>document.getElementById(id).hidden?'':preferenceButton(id,['Обновления','Экран телефона','Свернуть в трей'][i],['RefreshCw','Monitor','Minimize'][i])).join('')}
 ${people[SELF].uid?compactRadio('Bell','Уведомления','Заявки и приглашения в звонки',api.state().alerts,'alerts'):''}
 <button class="choice" ${act('classic')}>${icon('MonitorPlay',20)}<b class="grow">Панель трансляций FrameRoom</b>${icon('ChevronRight',16)}</button>
 ${compactRadio('Moon','Тёмная тема','',S.dark,'theme')}
 ${compactRadio('Palette','Узор в переписке','',S.paper,'paper')}
 ${compactRadio('Eye','Уменьшить движение','Отключает анимацию интерфейса',S.reduce,'reduce')}
 <div class="shortcuts"><h3>Быстрые клавиши</h3>${[['Поиск','Ctrl K'],['Микрофон в разговоре','M'],['Камера в разговоре','V'],['Отправить сообщение','Enter'],['Пауза и продолжение','Пробел'],['На весь экран','F'],['Вернуться','Esc']].map(([a,b])=>`<div>${a}<kbd>${b}</kbd></div>`).join('')}</div></div>`,`<span class="grow"></span><button class="btn primary" ${act('close')}>Готово</button>`,'settings-sheet');
}
