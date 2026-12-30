// The same popup is used over the web player and native video surfaces.
// Keep only local person numbers in the DOM and re-check the call on use.
let participantMenu=null;
function participantTrigger(i,source){
 return act('participant',i)+' data-participant="'+source+'" aria-haspopup="dialog" aria-expanded="false" aria-label="'+
  (i===SELF?'Вы':displayName(i))+' · Действия участника"';
}
function participantMutedIcon(i){
 if(i===SELF)return '';
 return '<span class="local-silence" data-muted-for="'+i+'" aria-label="Звук выключен у вас"'+
  ((voicePeer(i)||voiceActions?.playback?.(people[i]?.uid))?.volume===0?'':' hidden')+'>'+icon('VolumeX',15)+'</span>';
}
function participantContext(button){
 return button.closest('.channel-item')?.querySelector('.channel-row .jump')?.dataset.val||
  button.closest('.public-call')?.querySelector('[data-do=joinFriend]')?.dataset.val||'';
}
function participantState(m){
 if(!m||host.hidden||signal.aborted||dialog.open||people[m.i]?.uid!==m.uid)return null;
 const self=m.i===SELF,p=voicePeer(m.i);
 if(m.sid&&(voiceModel?.call?.sid!==m.sid||S.call?.sid!==m.sid||!self&&p?.id!==m.uid))return null;
 if(!m.sid&&m.source==='roster'&&!listeners(m.room).includes(m.i))return null;
 const active=!!m.sid&&(self||p.phase==='active');
 const mix=self?null:active?p:!m.sid&&!p?voiceActions?.playback?.(m.uid):null;
 const kick=active&&!self&&voiceModel.call.channel?p.kickToken:0;
 if(m.pendingKick&&m.pendingKick!==kick)return null;
 const relation=self?'self':api.relationship(m.uid);
 const health=m.sid&&lastHealth30?.sid===m.sid?lastHealth30:null;
 const repair=!!health&&!health.mesh&&!self&&!!peerHealth30(m.i,health)?.canRepair;
 return {mix,kick,self,active,relation,repair,health,name:people[m.i].display,pin:active&&S.call.others.length>0,
  pinned:S.spot===m.i,muted:mix?.volume===0,mic:self&&S.mic,ears:self&&S.ears};
}
function participantButton(action,label,symbol,disabled=false){
 const id=({profile:'card',message:'write',resetLevel:'reset',mute:'local',cancelKick:'cancel',confirmKick:'confirm'})[action]||action;
 return '<button type="button" class="popup-row entry" data-id="V05.'+id+'" data-person-action="'+action+'"'+(disabled?' disabled':'')+'>'+
  icon(symbol,17)+'<span>'+label+'</span></button>';
}
// Live voice cards share the same guarded handlers as the roster menu.
function activePeerCard30(m,s){
 const name=displayName(m.i),r=rooms[S.call.key],guest=!!s.kick&&!r?.people?.includes(m.i);
 const status=guest?'Приглашённый гость':({sent:'Заявка отправлена',incoming:'Входящая заявка',blocked:'Пользователь заблокирован',declined:'Заявка отклонена'})[s.relation]||
  (s.relation==='friend'&&online(m.i)?people[m.i].status:'В разговоре');
 const action=(key,id,text,symbol='')=>`<button type="button" class="voiceCardBtn30" data-id="V05.${id}" data-person-action="${key}">${symbol?frIcon(symbol,20):''}<span>${text}</span></button>`;
 const close=`<button type="button" class="ico" data-id="V05.close" data-person-action="close" aria-label="Закрыть">${frIcon('x',20)}</button>`;
 const heading=`<h2 class="voiceTitle30"><span class="cut">${m.pendingKick?'Отключить участника?':name}</span>${close}</h2>`;
 if(m.pendingKick)return `<section class="participant-menu voiceCard30" role="alertdialog" aria-label="Отключить от канала?" aria-describedby="kickInfo">
  ${heading}<div class="participant-confirm" id="kickInfo">${name} покинет голос. Членство в группе сохранится.</div>
  <div class="voiceCardActions30 confirm30">${action('cancelKick','cancel','Отмена')}${action('confirmKick','confirm','Отключить')}</div></section>`;
 const contact=({friend:action('message','write','Написать','chat'),incoming:action('accept','accept','Принять заявку','add'),
  sent:action('cancel','cancelRequest','Отменить заявку','x'),none:action('add','add','В друзья','add')})[s.relation]||'';
 return `<section class="participant-menu voiceCard30" data-zone="V05" role="dialog" aria-label="Действия участника">
  ${heading}
  <div class="participant-heading">${ava(m.i,48)}<span class="grow"><b class="cut">${name}</b><small class="cut">${esc(status)}</small></span></div>
  <div class="voiceCardActions30">${action('profile','card','Профиль','user')}${contact}${s.pin?action('pin','pin',s.pinned?'Открепить':'Закрепить','pin'):''}</div>
  <hr>
  <div class="participant-volume">
   <label for="participantVolume">Громкость у меня</label>
   <div class="voiceRange30"><input data-id="V05.volume" id="participantVolume" type="range" min="0" max="200" aria-label="Громкость собеседника"><output for="participantVolume"></output></div>
  </div>
  <div class="voiceCardActions30">${action('mute','local','Отключить звук у меня','head')}${action('resetLevel','reset','Сброс')}</div>
  ${s.health?`<div class="voiceCardActions30 healthActions30">${action('health','health',s.health.canCheck?'Проверить связь':'Качество связи','wave')}${s.repair?action('repair','repair','Восстановить соединение','retry'):''}</div>`:''}
  ${s.kick?action('kick','kick','Отключить от канала'):''}
 </section>`;
}
function participantContents(m,s){
 if(!s.self&&s.active&&s.mix)return activePeerCard30(m,s);
 const {self,relation,active,pinned,pin}=s;
 const status=self?'Ваш профиль':({friend:'В друзьях',sent:'Заявка отправлена',incoming:'Входящая заявка',
  blocked:'Пользователь заблокирован',declined:'Заявка отклонена'})[relation]||(active?'В разговоре':'Участник канала');
 const button=participantButton;
 let html='<div class="participant-heading">'+ava(m.i,42)+'<span><b class="truncate">'+displayName(m.i)+
  '</b><small>'+status+'</small></span></div>';
 if(s.mix){
  html+='<div class="participant-volume"><label for="participantVolume">'+icon('Volume2',16)+
   'Громкость<output for="participantVolume"></output></label>'+
   '<button type="button" class="reset-level" data-person-action="resetLevel" aria-label="Вернуть громкость 100%" title="Вернуть громкость 100%">Сброс</button>'+
   '<input data-id="V05.volume" id="participantVolume" type="range" min="0" max="200" aria-label="Громкость собеседника"></div>'+
   (active?'':'<div class="participant-note">Громкость при входе в разговор</div>')+
   button('mute','','VolumeX')+'<hr>';
 }
 if(self&&active)html+=button('mic',s.mic?'Выключить микрофон':'Включить микрофон',s.mic?'MicOff':'Mic')+
   button('ears',s.ears?'Выключить звук разговора':'Включить звук разговора',s.ears?'HeadphoneOff':'Headphones')+
   (meshCall()?'':button('settings','Голос и устройства','Settings'))+'<hr>';
 if(s.health)html+=button('health',s.health.canCheck?'Проверить связь':'Качество связи','Radio');
 if(s.repair)html+=button('repair','Восстановить соединение','RotateCw');
 if(pin)html+=button('pin',pinned?'Открепить':'Закрепить',pinned?'PinOff':'Pin');
 if(relation==='friend')html+=button('message','Написать сообщение','MessageCircleMore');
 else if(relation==='incoming')html+=button('accept','Принять заявку','UserRoundCheck');
 else if(relation==='sent')html+=button('cancel','Отменить заявку','X');
 else if(relation==='none'&&(!m.sid||active))html+=button('add','Добавить в друзья','UserRoundPlus');
 html+=button('profile',self?'Мой профиль':'Посмотреть профиль','UserRound');
 return '<section class="participant-menu" data-zone="V05" role="dialog" aria-label="Действия участника">'+html+'</section>';
}
function participantPosition(m){
 const w=popup.offsetWidth,h=popup.offsetHeight;
 if($('.voiceCard30',popup)){
  popup.style.left=Math.max(0,Math.round((innerWidth-w)/2))+'px';
  popup.style.top=Math.max(0,frMobile?innerHeight-h:(innerHeight-h)/2)+'px';return;
 }
 const edge=m.sidebar&&m.anchor?.getBoundingClientRect().right;
 const x=edge&&edge+w+17<=innerWidth?edge+8:m.x+w+9<=innerWidth?m.x:m.x-w;
 const y=m.y+h+9<=innerHeight?m.y:m.y-h;
 popup.style.left=range(9,innerWidth-w-9,x)+'px';popup.style.top=range(9,innerHeight-h-9,y)+'px';
}
function participantGain(m,s){
 const slider=$('#participantVolume',popup);if(!slider||!s.mix)return;
 const level=Math.round(100*(s.mix.volume??1)),percent=level+'%';
 slider.value=level;slider.style.setProperty('--fraction',level/2+'%');
 slider.setAttribute('aria-valuetext',percent);$('output',popup).textContent=slider.closest('.voiceCard30')?String(level):percent;
 const mute=$('[data-person-action=mute]',popup);
 if(mute.dataset.muted!==String(s.muted)){
  mute.dataset.muted=s.muted;
  mute.innerHTML=(mute.classList.contains('voiceCardBtn30')?frIcon(s.muted?'quiet':'head',20):icon(s.muted?'Volume2':'VolumeX',17))+'<span>'+(s.muted?'Вернуть звук у меня':'Отключить звук у меня')+'</span>';
 }
 for(const el of $$('[data-muted-for="'+m.i+'"]'))el.hidden=!s.muted;
}
function closeParticipant(restore=false){
 const m=participantMenu;if(!m)return;
 participantMenu=null;
 m.anchor?.setAttribute('aria-expanded','false');
 if($('.participant-menu',popup)){closePopup();popup.replaceChildren();}
 if(!restore||dialog.open||host.hidden)return;
 if(m.list&&S.room===m.room&&participantState(m)){
  callMembers();$('[data-voice-person="'+m.i+'"] button',dialog)?.focus({preventScroll:true});
 }else if(m.anchor?.isConnected)m.anchor.focus({preventScroll:true});
}
function syncParticipantMenu(){
 const m=participantMenu;if(!m)return;
 const s=participantState(m);
 if(popup.hidden||!s)return closeParticipant();
 if(!m.list){
  const same=b=>!!b.closest('.sidebar')===m.sidebar&&b.dataset.participant===m.source&&+b.dataset.val===m.i&&participantContext(b)===m.context&&b.getClientRects().length;
  if(!m.anchor?.isConnected||!same(m.anchor))m.anchor=$$('[data-participant]',app).find(same);
  if(!m.anchor)return closeParticipant();
  lastPopup=m.anchor;m.anchor.setAttribute('aria-expanded','true');
 }
 const key=JSON.stringify([s.name,people[m.i].status,s.relation,s.active,!!s.mix,s.kick,m.pendingKick,s.pin,s.pinned,s.mic,s.ears,s.health?.canCheck,s.repair,api.avatars.version]);
 if(m.key!==key){
  const focus=root.activeElement,focused=popup.contains(focus),action=focus?.dataset.personAction;
  m.key=key;popup.innerHTML=participantContents(m,s);applyStyles(popup);
  if(focused)(action&&$('[data-person-action="'+action+'"]',popup)||$('#participantVolume',popup)||$('button',popup))?.focus({preventScroll:true});
 }
 participantGain(m,s);participantPosition(m);
}
function openParticipant(button,event){
 const i=+button.dataset.val,uid=people[i]?.uid,source=button.dataset.participant;
 if(!uid||dialog.open&&S.dialog!=='callList')return;
 const list=source==='members'||source==='roster',local=['tile','seated','members'].includes(source);
 const sid=local?voiceModel?.call?.sid:'';
 if(local&&!sid)return;
 if(participantMenu?.anchor===button&&!popup.hidden&&event.type==='click')return closeParticipant(true);
 const rect=button.getBoundingClientRect(),pointer=event.type!=='keydown'&&(event.detail||event.clientX||event.clientY);
 closeParticipant();closePopup();hideTip();
 if(list)dismiss();
 const m=participantMenu={i,uid,source,sid,room:S.room,list,anchor:button,context:participantContext(button),
  sidebar:!!button.closest('.sidebar'),scrollTop:button.closest('.scroll')?.scrollTop,
  x:pointer?event.clientX:rect.left+rect.width/2,y:pointer?event.clientY:rect.top+rect.height/2};
 lastPopup=button;popup.hidden=false;popup.scrollTop=0;
 syncParticipantMenu();
 if(participantMenu===m)($('#participantVolume',popup)||$('button',popup))?.focus({preventScroll:true});
}
function setParticipantLevel(m,s,v){
 if(s.active)voiceActions.volume(m.uid,v);
 else voiceActions.presetVolume(m.uid,v);
 syncParticipantMenu();
}
function participantAction(action){
 const m=participantMenu,s=participantState(m);
 if(!s||popup.hidden)return closeParticipant();
 const {i,uid}=m;
 if(action==='close')return closeParticipant(true);
 if(action==='kick'&&s.kick){
  m.pendingKick=s.kick;syncParticipantMenu();
  $('[data-person-action=cancelKick]',popup)?.focus();return;
 }
 if(action==='cancelKick'){
  m.pendingKick=0;syncParticipantMenu();
  $('[data-person-action=kick]',popup)?.focus();return;
 }
 if(action==='confirmKick'&&m.pendingKick&&m.pendingKick===s.kick){
  closeParticipant();
  toast(voiceActions.kick(uid,m.sid,m.pendingKick)?'Участник отключён от канала':'Состав разговора изменился');return;
 }
 if(action==='resetLevel'&&s.mix)return setParticipantLevel(m,s,1);
 if(action==='mute'&&s.mix)return setParticipantLevel(m,s,s.muted?s.mix.restoreVolume||1:0);
 closeParticipant();
 if(action==='health'||action==='repair'){
  const h=readHealth30(m.sid);
  if(!h||action==='repair'&&(!s.repair||!peerHealth30(i,h)?.canRepair))return;
  openHealth30(m.sid);
  return healthAction30(action==='repair'?'voiceRepair':'voiceCheck',m.sid,i);
 }
 if(action==='profile')return showProfile(i);
 if(action==='pin'&&s.pin){
  S.spot=s.pinned?null:i;
  if(!surfaceCall())room(S.call.key);else render();
  $('.tile[data-camera="'+i+'"] [data-participant]')?.focus({preventScroll:true});return;
 }
 if(s.self){
  if(!s.active)return;
  if(action==='mic')toggleMic();
  if(action==='ears')toggleEars();
  if(action==='settings')voiceSettings();
  return;
 }
 if(action==='message'&&s.relation==='friend'){room(dm(i));$('#compose')?.focus();}
 if(action==='accept'&&s.relation==='incoming'){api.accept(uid);toast('Теперь вы друзья');}
 if(action==='cancel'&&s.relation==='sent'){api.reject(uid);toast('Заявка отменена');}
 if(action==='add'&&s.relation==='none'&&(!m.sid||s.active)){
  toast(api.requestParticipant(uid,people[i])?'Заявка в друзья отправлена':'Не удалось отправить заявку');
 }
}
listen(root,'click',e=>{
 const button=e.target.closest('[data-do]');
 if(button?.dataset.participant){
  e.preventDefault();e.stopPropagation();openParticipant(button,e);return;
 }
 const action=e.target.closest('[data-person-action]');
 if(action&&popup.contains(action)){e.stopPropagation();participantAction(action.dataset.personAction);}
},true);
listen(root,'contextmenu',e=>{
 const button=e.target.closest('[data-participant]')||e.target.closest('.tile[data-camera]')?.querySelector('[data-participant]');
 if(button){e.preventDefault();e.stopPropagation();openParticipant(button,e);}
},true);
listen(root,'input',e=>{
 if(e.target.matches('[data-gain]')){
  const i=+e.target.dataset.gain;
  queueMicrotask(()=>{for(const el of $$('[data-muted-for="'+i+'"]'))el.hidden=voicePeer(i)?.volume!==0;});
 }
 if(e.target.id!=='participantVolume')return;
 const m=participantMenu,s=participantState(m);
 if(!s?.mix||popup.hidden)return closeParticipant();
 setParticipantLevel(m,s,+e.target.value/100);
});
listen(window,'keydown',e=>{
 if(host.hidden||e.defaultPrevented||e.isComposing)return;
 const target=e.composedPath()[0],button=target?.closest?.('[data-participant]');
 if(button&&(e.key==='ContextMenu'||e.shiftKey&&e.key==='F10')){
  e.preventDefault();e.stopPropagation();openParticipant(button,e);return;
 }
 if(!participantMenu||popup.hidden||!popup.contains(target))return;
 if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeParticipant(true);return;}
 const tab=e.key==='Tab',next=e.key==='ArrowDown',prev=e.key==='ArrowUp';
 if(tab||!target.matches('input')&&(next||prev||e.key==='Home'||e.key==='End')){
  const items=$$('button:enabled,input:enabled',popup),n=items.length;
  const index=e.key==='Home'?0:e.key==='End'?n-1:(items.indexOf(target)+(prev||tab&&e.shiftKey?-1:1)+n)%n;
  e.preventDefault();e.stopPropagation();items[index]?.focus();
 }
},true);
const participantObserver=new MutationObserver(()=>{
 if(participantMenu&&(popup.hidden||!$('.participant-menu',popup)||host.hidden))closeParticipant();
});
participantObserver.observe(popup,{attributes:true,attributeFilter:['hidden'],childList:true});
participantObserver.observe(host,{attributes:true,attributeFilter:['hidden']});
signal.addEventListener('abort',()=>participantObserver.disconnect(),{once:true});
listen(window,'blur',()=>closeParticipant());
