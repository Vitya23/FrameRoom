// These settings are private to the current profile. An override on a group
// takes precedence but never changes a child's own alert preference.
const channelAlertTypes={
 all:['Все сообщения','BellRing'],
 mentions:['Только упоминания','AtSign'],
 silent:['Без звука','BellOff']
};
const alertDurations=[[15,'15 мин'],[60,'1 час'],[480,'8 часов'],[1440,'24 часа']];
const canSetChannelAlerts=k=>rooms[k]?.g!=null&&!rooms[k].retired&&!!chatAddress(k);
const canMuteGroup=g=>!!g?.gid&&!g.retired;
function channelAlertTime(until){
 if(until===-1)return 'Без звука навсегда';
 const now=new Date(),end=new Date(until);
 return 'Пауза до '+(now.toDateString()===end.toDateString()?'':'завтра ')+end.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
}
function alertBell(key,group){
 const name=group?groups[key].name:rooms[key].name;
 const parent=!group&&chatStore.groupMuteUntil(rooms[key].g);
 const until=parent||(group?chatStore.groupMuteUntil(+key):chatStore.snoozeUntil(key));
 const mode=group?'group':chatStore.alertMode(key);
 const state=until===-1?'silent':until?'snoozed':mode;
 const label=until?(parent?'Группа · ':'')+channelAlertTime(until):group?'Уведомления группы':channelAlertTypes[mode][0];
 const symbol=state==='all'?'BellRing':state==='silent'||state==='snoozed'?'BellOff':'Bell';
 return {symbol,state,tip:(group?'Вся группа':'Уведомления')+' · '+name+' · '+label};
}
function alertButton(key,group,size){
 const {state,tip,symbol}=alertBell(key,group);
 return '<button type="button" data-id="G06.bell" class="ib ico alert-trigger" aria-haspopup="menu" data-alert="'+state+'" '+
  act(group?'groupAlerts':'channelAlerts',key,tip)+'>'+icon(symbol,size)+'</button>';
}
function channelAlertButton(k,small=false){
 return canSetChannelAlerts(k)?alertButton(k,false,small?16:20):'';
}
function groupAlertButton(g){return canMuteGroup(g)?alertButton(g.id,true,17):'';}
function pinnedChannels(){
 const items=[];
 for(const g of groups)for(const k of g.channels){
  const r=rooms[k];if(!r?.pinnedChannel||!canSetChannelAlerts(k))continue;
  const active=roomOpen()&&S.room===k,jump=r.kind==='voice'&&!inCall(k)?'join':'room';
  const unread=S.unread[k]||0;
  items.push('<div class="channel-item"><div class="channel-row'+(chatStore.alertsMuted(k)?' is-muted':'')+'" data-channel-key="'+esc(k)+'">'+
   '<button class="jump channel'+(active?' active':'')+'" '+act(jump,k,(jump==='join'?'Войти · ':'')+g.name+' · '+r.name)+(active?' aria-current="page"':'')+'>'+
   icon(roomIcon(r),17)+'<span class="channel-summary"><b class="truncate">'+esc(r.name)+'</b><small class="truncate">'+esc(g.name)+'</small></span>'+
   (stream(k)?'<i class="hot"></i>':'')+mentionBadge(k)+(unread?'<span class="channel-unread">'+(unread>99?'99+':unread)+'</span>':'')+
   '</button>'+channelAlertButton(k,true)+'</div></div>');
 }
 return items.length?'<section class="pinned-channels channel-section"><h4>'+icon('Pin',13)+'Закреплённые</h4>'+items.join('')+'</section>':'';
}
function alertOption(action,value,label,symbol,style=''){
 return '<button type="button" role="menuitem" class="popup-row '+style+'" '+act(action,value)+'>'+icon(symbol,17)+label+'</button>';
}
function alertPause(action,until){
 const buttons=alertDurations.map(([n,title])=>'<button type="button" role="menuitem" '+act(action,n)+'>'+title+'</button>').join('');
 return '<div class="alerts-pause"><small>'+(until?channelAlertTime(until):'Приостановить на')+'</small>'+
  (until?alertOption(action,0,'Возобновить сейчас','Bell','resume'):'<div>'+buttons+'</div>')+'</div>';
}
function alertHint(note){
 return '<p>'+(people[SELF].presence==='dnd'?'Включён статус «Не беспокоить». Уведомления приостановлены.':note)+'</p>';
}
function groupAlertMenu(g){
 const until=chatStore.groupMuteUntil(g.id),name=esc(g.name);
 return '<section class="channel-alerts group-alerts" data-group="'+g.id+'" role="menu" aria-label="Уведомления группы · '+name+'">'+
  '<header><small>Уведомления всей группы</small><b class="truncate">'+name+'</b></header>'+
  (until===-1?'':alertOption('muteGroup',-1,'Без звука навсегда','BellOff'))+alertPause('muteGroup',until)+
  alertHint(until?'После включения вернутся настройки каждого канала.':'Для всех каналов группы, в том числе новых. Голос собеседников и звук показа останутся.')+'</section>';
}
function channelAlertMenu(k){
 const r=rooms[k],until=chatStore.snoozeUntil(k),name=esc(r.name),parent=chatStore.groupMuteUntil(r.g);
 const mode=until===-1?'silent':chatStore.alertMode(k);
 const items=Object.entries(channelAlertTypes).map(([v,[title,symbol]])=>
  '<button type="button" role="menuitemradio" aria-checked="'+(v===mode)+'" class="popup-row" '+act('setChannelAlerts',v)+'>'+
   icon(symbol,17)+title+(v==='silent'?'<small>Навсегда</small>':'')+(mode===v?'<span class="check">'+icon('Check',17)+'</span>':'')+'</button>').join('');
 const pause=mode==='silent'&&until!==-1?'':alertPause('snoozeChannel',until);
 let note=window.frameRoomAndroid?'Уведомления только в открытом приложении.':'Уведомления только в сети. Пропущенные сообщения придут без звука.';
 if(parent)note='Вся группа «'+esc(groups[r.g].name)+'» заглушена. Настройка канала вступит в силу после включения группы.';
 else if(mode==='silent')note='Непрочитанные и отметки @ останутся видны.';
 else if(until)note='После паузы вернётся режим «'+channelAlertTypes[mode][0]+'».';
 else if(mode==='mentions')note=window.frameRoomAndroid?'Упоминания @ только в открытом приложении.':'Упоминания @ только в сети. Пропущенные сообщения придут без звука.';
 const pin=r.pinnedChannel;
 return '<section class="channel-alerts" data-channel="'+esc(k)+'" role="menu" aria-label="Уведомления · '+name+'">'+
  '<header><small>Канал · '+esc(groups[r.g].name)+'</small><b class="truncate">'+name+'</b></header>'+items+pause+alertHint(note)+
  '<div class="alerts-extra">'+alertOption('pinChannel',pin?'off':'on',pin?'Открепить канал':'Закрепить канал',pin?'PinOff':'Pin')+'</div></section>';
}
let alertTimer=0,alertScroll=0;
function refreshAlertBells(){
 // Updating these controls must not replace a live player or a draft.
 for(const button of $$('[data-do=groupMenu30]',app)){
  const group=groups[+button.dataset.val];if(canMuteGroup(group))button.dataset.alert=alertBell(group.id,true).state;
 }
 for(const b of $$('.alert-trigger',app)){
  const group=b.dataset.do==='groupAlerts',key=b.dataset.val;
  if(group?!canMuteGroup(groups[key]):!canSetChannelAlerts(key))continue;
  const {state,tip,symbol}=alertBell(key,group);
  if(b.dataset.alert!==state)b.innerHTML=icon(symbol,group?17:b.closest('.channel-row')?16:20);
  b.dataset.alert=state;b.dataset.tip=tip;b.setAttribute('aria-label',tip);
  b.closest(group?'[data-group-id]':'.channel-row')?.classList.toggle('is-muted',state==='silent'||state==='snoozed');
 }
}
function scheduleChannelAlerts(){
 clearTimeout(alertTimer);alertTimer=0;
 let nearest=Infinity;
 function consider(until){if(until>0&&until<nearest)nearest=until;}
 for(const g of groups){
  consider(chatStore.groupMuteUntil(g.id));
  for(const k of g.channels)consider(chatStore.snoozeUntil(k));
 }
 if(!Number.isFinite(nearest))return;
 alertTimer=setTimeout(()=>{
  if(signal.aborted)return;
  refreshAlertBells();
  if(!popup.hidden&&$('.channel-alerts',popup))closePopup();
  scheduleChannelAlerts();
 },Math.min(86400000,Math.max(0,nearest-Date.now())+30));
}
signal.addEventListener('abort',()=>clearTimeout(alertTimer),{once:true});
function placeChannelAlerts(anchor){
 const rect=anchor.getBoundingClientRect(),w=popup.offsetWidth,h=popup.offsetHeight;
 const side=anchor.closest('.channel-row,.group-head')?.getBoundingClientRect();
 const x=side?side.right+7:rect.right-w;
 const y=side?rect.top:rect.bottom+7;
 popup.style.left=range(9,innerWidth-w-9,x)+'px';
 popup.style.top=range(9,innerHeight-h-9,y)+'px';
}
function restoreChannelAlerts(anchor){
 const {group,channel}=$('.channel-alerts',popup).dataset;
 const scope=['.pinned-channels','.current-channel','.sidebar','.channel-hub','.topbar','.call-heading'].find(q=>lastPopup.closest(q));
 if(!scope||(group!=null?!canMuteGroup(groups[group]):!canSetChannelAlerts(channel)))return closePopup();
 lastPopup=$$(scope+' [data-do]',app).find(b=>b.dataset.do===anchor.do&&b.dataset.val===anchor.val&&b.getClientRects().length);
 if(lastPopup)placeChannelAlerts(lastPopup);else closePopup();
}
function openAlertMenu(button,content){
 if(host.hidden||dialog.open)return;
 closeParticipant();menu(button,content);
 if(popup.hidden)return;
 alertScroll=button.closest('.scroll')?.scrollTop;
 popup.scrollTop=0;placeChannelAlerts(button);
 ($('[aria-checked=true]',popup)||$('.resume',popup)||$('button',popup))?.focus({preventScroll:true});
}
// Compact context menus remain available on a channel row. The header
// opens the full settings sheet, using the same local preference store.
function alertSheet30(k,id=rooms[k]?.g,whole=false){
 const g=groups[id];
 if(!canMuteGroup(g))return;
 const choices=g.channels.filter(key=>canSetChannelAlerts(key)&&rooms[key].g===id);
 if(!choices.includes(k))k=choices.includes(S.room)?S.room:choices[0];
 if(!k)whole=true;
 const until=whole?chatStore.groupMuteUntil(id):chatStore.snoozeUntil(k);
 const mode=whole?chatStore.groupAlertMode(id):chatStore.alertMode(k);
 const name=whole?g.name:rooms[k].name;
 const toggles=[['Канал',false],['Группа',true]].map(([name,value],i)=>
  `<button class="${whole===value?'sel':'secondary'}" data-id="G06.level.${i}" aria-pressed="${whole===value}" ${!value&&!k?'disabled':''}>${name}</button>`).join('');
 const options=Object.entries(channelAlertTypes).map(([value,[title]])=>
  `<option value="${value}" ${value===mode?'selected':''}>${title}</option>`).join('');
 const timeButtons=[[15,'15 минут'],[60,'1 час'],[480,'8 часов'],[1440,'24 часа'],[-1,'Бессрочно']].map(([n,t],i)=>
  `<button type="button" data-id="G06.pause${i}" data-pause="${n}" class="secondary">${t}</button>`).join('');
 const parent=!whole&&chatStore.groupMuteUntil(id);
 const info=parent?'Пауза группы имеет приоритет. После неё вернутся настройки каналов.':
  whole?'Сигналы группы действуют в каналах без отдельной настройки. Пауза действует на все каналы.':
   'Сигналы для «'+name+'» не влияют на звук разговора. У каналов нет облачной доставки.';
 present('alertSheet30','Уведомления',`<section class="stack" data-zone="G06">
  <div class="wrap">${toggles}</div>
  <label class="stack"><b>Сигналы</b><select data-id="G06.mode" aria-label="Сигналы · ${esc(name)}">${options}</select></label>
  <h3>Приостановить звук</h3><div class="wrap">${timeButtons}</div>
  <div class="note" role="status">${until?esc(channelAlertTime(until))+'. ':''}${esc(info)}</div>
  <button type="button" class="link" data-id="G06.resume" data-pause="0" ${until?'':'disabled'}>Возобновить сейчас</button>
  </section>`,`<button class="btn primary" data-id="G06.done" ${act('close')}>Готово</button>`,'form-sheet frAlerts30');
 const scope=$('[data-zone=G06]',dialog);
 const current=()=>S.dialog==='alertSheet30'&&scope.isConnected&&groups[id]===g&&canMuteGroup(g)&&
   (whole||canSetChannelAlerts(k)&&rooms[k].g===id);
 const refresh=ok=>{
  if(!ok){toast('Не удалось сохранить настройку.');return;}
  soundPresence();refreshAlertBells();scheduleChannelAlerts();
  alertSheet30(k,id,whole);
 };
 for(const [i,btn] of $$('[data-id^="G06.level."]',scope).entries())btn.onclick=()=>{
  if(current())alertSheet30(k,id,!!i);
 };
 for(const btn of $$('[data-pause]',scope))btn.onclick=()=>{
  if(!current())return;
  const n=Number(btn.dataset.pause);
  refresh(whole?chatStore.muteGroup(id,n):chatStore.snooze(k,n));
  if(n)$('[data-pause="'+n+'"]',dialog)?.classList.add('sel');
 };
 $('select',scope).onchange=e=>{
  if(!current())return;
  const mode=e.currentTarget.value;
  refresh(whole?chatStore.setGroupAlertMode(id,mode):chatStore.setAlertMode(k,mode));
  $('select',dialog)?.focus();
 };
}
function showChannelAlerts(button,k){
 if(button?.closest('.topbar,.roomUtility,.call-heading')&&canSetChannelAlerts(k))return alertSheet30(k);
 if(canSetChannelAlerts(k))openAlertMenu(button,channelAlertMenu(k));
}
function showGroupAlerts(button,id){
 if(canMuteGroup(groups[id]))openAlertMenu(button,groupAlertMenu(groups[id]));
}
function updateChannelAlerts(button,action,value){
 const section=button.closest('.channel-alerts');
 const embedded=section&&['channelAccess','moveChannel'].includes(S.dialog)&&dialog.contains(section)&&section.dataset.channel===$('#submit',dialog)?.dataset.val&&section.closest('#channelAlerts30');
 if(!section||!popup.contains(section)&&!embedded)return;
 const {channel:k,group}=section.dataset;
 let ok=false;
 if(action==='muteGroup'&&group!=null)ok=chatStore.muteGroup(+group,Number(value));
 else if(canSetChannelAlerts(k)){
  if(action==='pinChannel')ok=chatStore.pinChannel(k,value==='on');
  if(action==='snoozeChannel')ok=chatStore.snooze(k,Number(value));
  if(action==='setChannelAlerts')ok=value==='silent'?chatStore.snooze(k,-1):chatStore.setAlertMode(k,value);
 }
 if(!ok){toast('Не удалось сохранить настройку.');return;}
 if(embedded){
  embedded.hidden=true;embedded.replaceChildren();
  const toggle=$('[data-do=configBell30]',dialog);
  toggle?.setAttribute('aria-expanded','false');toggle?.focus();
 }
 if(action==='pinChannel'){
  if(embedded)$('[data-do=configPin30]',dialog).innerHTML=frIcon('pin',16)+(rooms[k].pinnedChannel?'Открепить':'Закрепить у меня');
  render();
  const row=$$('.channels-tree [data-channel-key]').find(el=>el.dataset.channelKey===k);
  if(row)$('.jump',row)?.focus();
  return;
 }
 soundPresence();refreshAlertBells();scheduleChannelAlerts();
 lastPopup?.focus?.({preventScroll:true});
}
function channelAlertKeys(e,target){
 if(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10'){
  const row=target.closest('.channel-row[data-channel-key]');
  const group=target.closest('.group-head,.group-card>header')?.querySelector('[data-do=groupAlerts]');
  if(row||group){
   e.preventDefault();e.stopPropagation();
   if(row)showChannelAlerts(row.querySelector('.jump'),row.dataset.channelKey);
   else showGroupAlerts(group,+group.dataset.val);
   return true;
  }
 }
 if(popup.hidden||!target.closest('.channel-alerts'))return false;
 const items=$$('button',popup),i=items.indexOf(target);
 if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','Escape','Tab'].includes(e.key))return false;
 e.preventDefault();e.stopPropagation();
 if(e.key==='Escape'||e.key==='Tab'){closePopup();lastPopup?.focus?.({preventScroll:true});return true;}
 const dir=e.key==='ArrowUp'||e.key==='ArrowLeft'?-1:1;
 items[e.key==='Home'?0:e.key==='End'?items.length-1:(i+items.length+dir)%items.length]?.focus();
 return true;
}
function openChannelAlert(k){
 if(!signal.aborted&&!host.hidden&&!dialog.open&&!S.writing&&rooms[k]?.kind==='group'&&noticeScope30(k)){room(k,false,true);return;}
 if(signal.aborted||host.hidden||dialog.open||S.writing||!canSetChannelAlerts(k))return;
 room(k,false,true);
 if(rooms[k].kind==='stream'&&!S.chat){S.chat=true;render({bottom:true});}
}
function mutedChannelInvite(id,address,voice){
 const k=address&&chatLookup(address),r=rooms[k];
 return !!(r&&r.g!=null&&(voice?r.kind==='voice':['voice','stream'].includes(r.kind))&&
  conversationMembers(r).includes(byUid.get(id))&&chatStore.alertsMuted(k));
}
