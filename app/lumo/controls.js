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
