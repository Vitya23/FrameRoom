function hideTip(){hint.hidden=true}
let messageAnchor30=null;
function closePopup(){
 messageAnchor30=null;
 const previous=!popup.hidden&&popup.contains(root.activeElement)?lastPopup:null;
 popup.hidden=true;
 if(previous?.isConnected)previous.focus?.({preventScroll:true});
}
let lastPopup='',hintTimer,hoverButton;
listen(window,'resize',()=>{
 if(!popup.hidden&&lastPopup?.isConnected&&popup.querySelector('.menuHeading30,.voiceMenu30'))position(popup,lastPopup);
});
function position(el,button,tip=false){
 const rect=button.getBoundingClientRect(),w=el.offsetWidth,h=el.offsetHeight;
 let x=rect.left+(rect.width-w)*.5,y=rect.top-h-9;
 if(!tip&&el===popup&&!frMobile&&(el.firstElementChild?.classList.contains('menuHeading30')||el.querySelector('.voiceMenu30'))){
  const r={left:innerWidth/2-150,right:innerWidth/2+150,bottom:116,top:100};
  x=r.left+w<=innerWidth-12?r.left:r.right-w;
  y=r.bottom+6+h>innerHeight-12?r.top-h-6:r.bottom+6;
  el.style.left=range(12,innerWidth-w-12,Math.round(x))+'px';
  el.style.top=range(12,innerHeight-h-12,Math.round(y))+'px';
  return;
 }else if(y<8)y=rect.bottom+9;
 el.style.left=range(9,innerWidth-w-9,x)+'px';
 el.style.top=range(9,innerHeight-h-9,y)+'px';
}
function menu(button,body){
 if(!popup.hidden&&lastPopup===button){closePopup();return}
 const row=button.closest?.('.history .msg[data-msg]');
 messageAnchor30=row?{key:S.room,index:+row.dataset.msg,item:here()?.messages[+row.dataset.msg],top:row.closest('.history').scrollTop}:null;
 hideTip();lastPopup=button;popup.innerHTML=body;popup.hidden=false;position(popup,button);
}
function option(a,label,ic='',v='',selected=false){
 return `<button class="popup-row" ${act(a,v)}>${ic?icon(ic,17):''}${label}${selected?`<span class="check">${icon('Check',17)}</span>`:''}</button>`
}
const presenceHints={
 online:'Друзья видят, что вы в сети.',
 away:'Друзья видят, что вы отошли. Уведомления приходят как обычно.',
 dnd:'Уведомления и звонки не прозвучат. Сообщения продолжат приходить.',
 invisible:'В списке друзей вы будете не в сети. В звонках и эфирах вас по-прежнему видно.'
};
function ownPresence(){
 const mode=people[SELF]?.presence;
 return Object.hasOwn(presenceLabels,mode)?mode:'online';
}
function presencePicker(){
 const current=ownPresence();
 return `<div class="presence-picker"><h3>Мой статус</h3>
 <div class="presence-options" role="radiogroup" aria-label="Мой статус">
 ${Object.entries(presenceLabels).map(([mode,label])=>`<button type="button" ${act('setPresence',mode)}
  role="radio" aria-checked="${mode===current}" tabindex="${mode===current?0:-1}" title="${presenceHints[mode]}">
  <i class="presence-mark" data-presence="${mode}" aria-hidden="true"></i>${label}${icon('Check',16)}</button>`).join('')}
 </div><p data-presence-note role="status">${presenceHints[current]}</p></div>`;
}
function paintPresencePicker(picker,current){
 for(const button of $$('[data-do=setPresence]',picker)){
  const selected=button.dataset.val===current;
  if(button.getAttribute('aria-checked')!==String(selected)){
   button.setAttribute('aria-checked',selected);
   button.tabIndex=selected?0:-1;
  }
 }
 const hint=$('[data-presence-note]',picker);
 if(hint.textContent!==presenceHints[current])hint.textContent=presenceHints[current];
}
function choosePresence(button,mode){
 if(!people[SELF]?.uid||!Object.hasOwn(presenceLabels,mode))return;
 const picker=button.closest('.presence-picker');
 if(!picker)return;
 if(api.setPresence(mode))paintPresencePicker(picker,mode);
 else if(popup.contains(picker))toast('Не удалось сменить статус.');
 else $('[data-presence-note]',picker).textContent='Не удалось сменить статус.';
}
function quickPresence(button){
 const header='<div class="spread"><small>Мой статус</small><button type="button" class="ico" data-id="F03.close" '+act('close','','Закрыть')+'>'+frIcon('close',16)+'</button></div>'+
  '<div class="row">'+ava(SELF,48,true)+'<div class="grow"><b class="cut">'+displayName(SELF)+'</b><small class="cut">'+esc(people[SELF].bio)+'</small></div></div>';
 const profile='<footer><button type="button" class="secondary" data-id="F03.profile" '+act('profile',SELF)+'>'+frIcon('user')+'<span>Изменить профиль</span></button></footer>';
 menu(button,'<div class="statusMenu30">'+header+presencePicker()+profile+'</div>');
 for(const el of $$('[data-do=setPresence]',popup))el.dataset.id='F03.status.'+Object.keys(presenceLabels).indexOf(el.dataset.val);
 applyStyles(popup);
 if(!frMobile&&!popup.hidden){
  popup.style.left=Math.max(9,Math.min(innerWidth-popup.offsetWidth-9,innerWidth/2-144))+'px';
  popup.style.top=Math.max(9,Math.min(122,innerHeight-popup.offsetHeight-9))+'px';
 }
 if(!popup.hidden)$('[aria-checked=true]',popup)?.focus({preventScroll:true});
}
