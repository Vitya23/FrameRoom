// Preview only. The authenticated gallery capture owns the stream. This
// controller never opens a capture, stops a track or changes its enabled flag.
(()=>{
'use strict';
const web=window.chrome?.webview;
if(!window.frameRoomPreview||!web||location.origin!=='http://127.0.0.1:57861')return;
const $=id=>document.getElementById(id);
const box=$('preview'),video=$('video'),top=box.querySelector('.onair'),controls=$('broadcastControls');
const engine=$('previewEngine');
let source=null,active=null,failed=null,covered=false,minimized=false,paused=false;
let projection=null;
const inactive=()=>covered||((source||paused)&&(minimized||document.hidden));
function status(text,title,retry=false){
  const changed=engine.hidden||engine.textContent!==text;
  engine.hidden=false;engine.disabled=!retry;
  engine.textContent=text;engine.title=title;
  engine.setAttribute('aria-label',title);
  if(changed)projection?.changed();
}
function send(id,op){web.postMessage('fr-preview '+id+' '+op);}
function pause(){
  if(video.srcObject&&!video.paused){paused=true;video.pause();}
}
function resume(){
  if(!paused||inactive()||!video.srcObject)return;
  paused=false;video.play().catch(()=>{});
}
function hide(){
  if(!engine.hidden)projection?.changed();
  engine.hidden=true;
  const s=active;
  if(!s)return;
  active=null;clearTimeout(s.timeout);
  try{send(s.id,'hide');}catch{}
  box.classList.remove('native-preview');
}
function fail(s,reason='Не удалось запустить Direct3D 11.'){
  if(active!==s)return;
  failed=reason;hide();layout();
}
function layout(){
  if(inactive()){hide();pause();return;}
  if(!source){hide();resume();return;}
  // In the messenger the same <video> is projected through a slot. Its
  // original parent is parked in the old panel and has no usable bounds.
  if(projection){
    const area=projection.viewport('preview');
    if(!area){hide();pause();return;}
    return place(area);
  }
  const full=document.fullscreenElement;
  if(box.closest('[hidden]')||video.hidden||!$('cover').hidden||!$('veil').hidden||
     (full&&!full.contains(box))||
     [...document.querySelectorAll('dialog[open]')].some(d=>!d.contains(box))){
    hide();pause();return;
  }
  const r=box.getBoundingClientRect();
  // Reserve the control bars outside the swap chain. Clipping the picture
  // itself to make space for them would cut off the game's HUD.
  const y=Math.max(r.top,top.getBoundingClientRect().bottom,$('liveAudience').getBoundingClientRect().bottom)+4;
  const bar=controls.getBoundingClientRect();
  const end=bar.height?Math.min(r.bottom,bar.top-4):r.bottom;
  let from=Math.max(y,0),to=Math.min(end,innerHeight);
  for(let el=box.parentElement;el;el=el.parentElement){
    if(getComputedStyle(el).overflowY==='visible')continue;
    const a=el.getBoundingClientRect();from=Math.max(from,a.top);to=Math.min(to,a.bottom);
  }
  if(r.width<8||to-from<8||r.left<0||r.right>innerWidth+1){
    hide();resume();status('Web','Для Direct3D 11 разверните окно и покажите предпросмотр целиком.');return;
  }
  place([r.left,y,r.width,end-y,from-y,end-to]);
}
function place(area){
  if(failed){
    resume();status('Web ↻',failed+' Нажмите, чтобы повторить попытку.',true);return;
  }
  const zoom=window.devicePixelRatio||1;
  const rect=area.map(n=>Math.round(n*zoom)).join(' ');
  if(!active){
    const s=active={id:source.id};
    status('…','Ожидаем первый кадр Direct3D 11');
    s.timeout=setTimeout(()=>fail(s,'Нет подтверждения первого кадра Direct3D 11.'),3000);
  }
  if(active.rect===rect)return;
  active.rect=rect;
  try{send(active.id,'place '+rect);}catch{fail(active);}
}
function sync(info,hidden){
  // Both gallery transports set shared (true for a mapping, false for the
  // loopback stream) once the authorized request delivers its headers.
  const next=typeof info?.shared==='boolean'&&['window','monitor'].includes(info.mode)&&/^[0-9a-f]{32}$/.test(info.id)?info:null;
  if(next?.id!==source?.id||hidden){failed=null;hide();}
  source=next;covered=!!hidden;layout();
}
function clear(){
  source=failed=null;covered=paused=false;hide();
}
engine.addEventListener('click',()=>{
  if(!source||!failed||inactive())return;
  failed=null;layout();
});
web.addEventListener('message',({data})=>{
  if(data==='fr-preview minimized'||data==='fr-preview restored'){
    minimized=data==='fr-preview minimized';layout();return;
  }
  const s=active;
  if(!s)return;
  if(projection&&data==='fr-preview '+s.id+' motion')return projection.motion();
  if(projection&&data==='fr-preview '+s.id+' fullscreen')return projection.fullscreen();
  if(data==='fr-preview '+s.id+' error')return fail(s);
  if(data!=='fr-preview '+s.id+' ready')return;
  layout();
  if(active!==s)return;
  clearTimeout(s.timeout);s.ready=true;
  box.classList.add('native-preview');pause();
  status('D3D11','Предпросмотр ведущего работает через Direct3D 11');
});
video.addEventListener('playing',()=>{if(inactive()||active?.ready)pause();});
const resize=new ResizeObserver(layout);
for(const el of [box,top,controls])resize.observe(el);
const changes=new MutationObserver(layout);
changes.observe(document.body,{subtree:true,attributes:true,attributeFilter:['open']});
for(const el of [$('studio'),$('veil'),$('watchSlot')])changes.observe(el,{attributes:true,attributeFilter:['hidden']});
window.addEventListener('scroll',layout,true);
window.addEventListener('resize',layout);
window.addEventListener('pagehide',clear);
document.addEventListener('visibilitychange',layout);
document.addEventListener('fullscreenchange',layout);
window.FrameNativePreview={sync,clear,layout,project(ui){projection=ui;layout();}};
})();
