// WebRTC friend channels are the actual browser route. Never request a
// native socket, consume a Mesh grant or infer a call route from a chat.
(()=>{
 'use strict';
 const modes=Object.freeze({rtc:'WebRTC',turn:'Только TURN'}),key='frameroom.pwa.transport.1';
 function mode(privacy){
  try{return privacy||localStorage.getItem(key)==='turn'?'turn':'rtc';}catch{return 'turn';}
 }
 function choose(value,privacy){
  if(!Object.hasOwn(modes,value)||privacy&&value!=='turn')return false;
  try{localStorage.setItem(key,value);return true;}catch{return false;}
 }
 function create(o){
  const policy=mode(o.privacy);
  const noop=()=>{};
  return {mode:policy,start:noop,close:noop,receive:noop,hello:noop,forget:noop,announce:noop,restore:noop,
   current:noop,known:()=>false,online:()=>false,presence:noop,sendProfile:noop,
   test:noop,
   report(){const links=o.peers();return Object.entries(o.book()?.contacts||{}).filter(([,r])=>r.state==='friend')
    .map(([id,r])=>({name:r.name,...(window.FrameTraffic.profile(links?.get(id))||{route:'Нет соединения'})}));}};
 }
 window.FrameFriendPaths=Object.freeze({modes,mode,choose,create});
})();
