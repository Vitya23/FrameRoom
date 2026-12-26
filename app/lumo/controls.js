function hideTip(){hint.hidden=true}
function closePopup(){popup.hidden=true}
let lastPopup='',hintTimer,hoverButton;
function position(el,button,tip=false){
 const rect=button.getBoundingClientRect(),w=el.offsetWidth,h=el.offsetHeight;
 let x=rect.left+(rect.width-w)*.5,y=rect.top-h-9;
 if(y<8)y=rect.bottom+9;
 el.style.left=range(9,innerWidth-w-9,x)+'px';
 el.style.top=range(9,innerHeight-h-9,y)+'px';
}
function menu(button,body){
 if(!popup.hidden&&lastPopup===button){closePopup();return}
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
 menu(button,presencePicker());
 if(!popup.hidden)$('[aria-checked=true]',popup)?.focus({preventScroll:true});
}
