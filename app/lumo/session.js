// Only presentation values from local templates. Keep the desktop CSP
// restrictive, including the ban on inline style attributes.
function applyStyles(container){
 for(const el of $$('[data-lumo-style]',container)){
  const [key,value]=el.dataset.lumoStyle.split(':');
  el.removeAttribute('data-lumo-style');
  if(['--person','--size','--cols','--fraction','height'].includes(key)&&value&&!/[;{}]/.test(value))
   el.style.setProperty(key,value);
 }
}
const appearance=['paper','dark','reduce','hideSound','defaultQuality','sounds'];
function saveAppearance(){
 api.savePreferences(Object.fromEntries(appearance.map(k=>[k,S[k]])));
}
function requests(){navigate('friends');S.filter='sent';render();}
const oldPanel=document.getElementById('app');
const backToChats=document.createElement('button');
backToChats.id='backToChats';backToChats.className='navrow';
backToChats.textContent='Вернуться в чаты';
document.getElementById('tabCast').before(backToChats);
listen(backToChats,'click',()=>switchPanel(false));
function switchPanel(classic){
 if(api.voice()?.busy()||api.state().watching||api.state().phase!=='idle'||S.writing){
  if(classic)toast('Завершите текущий сеанс перед сменой панели.');
  else document.getElementById('tabCalls').click();
  return;
 }
 if(classic){stopAudio();soundVoice(null);}
 suspendShare(classic);
 host.hidden=classic;oldPanel.inert=!classic;
 document.body.toggleAttribute('data-lumo',!classic);
 api.voice()?.surface(classic?null:voiceUpdate);
 if(!classic)render({bottom:true});
}
let fingerprint='',scheduled=false;
function update(){
 if(signal.aborted||scheduled)return;
 scheduled=true;
 queueMicrotask(()=>{
  scheduled=false;if(signal.aborted)return;
  const s=api.snapshot(),key=JSON.stringify([s.me,api.avatars.version,s.online,s.people,s.voice.channels,s.offers,s.callOffers,s.callViewers,s.voiceSid,s.host,s.grant,s.count,s.phase,s.paused,s.watchingCount,s.alerts]);
  if(key===fingerprint)return;
  fingerprint=key;
  updateContacts(s);soundPresence();chatOnline();
  if(!host.hidden)render();
 });
}
const layoutChanges=new MutationObserver(rows=>{
 if(rows.some(row=>Array.from(row.addedNodes).some(node=>node.nodeType===1)))applyStyles(root);
});
const canRestartLumo=()=>!dialog.open&&!recording&&!posting.size&&!S.call&&!voiceModel?.incoming&&
 !Object.keys(S.pendingFile).length&&chatStore.canRestart();
function destroy(){
 if(signal.aborted)return;
 if(window.FrameLumoCanRestart===canRestartLumo)delete window.FrameLumoCanRestart;
 api.clearChannelNotice?.();destroySounds();
 abortController.abort();layoutChanges.disconnect();
 clearInterval(clockTimer);clearTimeout(hintTimer);clearTimeout(toastTimer);
 if(dialog.open)dialog.close();
 api.voice()?.surface(null);voiceDispose();destroyShare();
 oldPanel.inert=false;document.body.removeAttribute('data-lumo');
 backToChats.remove();host.remove();
 return destroyMessages();
}
const clockTimer=setInterval(()=>{if(!host.hidden&&!document.hidden)times();},1000);
try{
 const prefs=api.preferences();
 for(const k of appearance)if(typeof prefs[k]===typeof S[k])S[k]=prefs[k];
 if(!qualities[S.defaultQuality])S.defaultQuality=1;
 updateContacts(api.snapshot());
 await Promise.all([styled,initMessages()]);
 scheduleChannelAlerts();
 if(rooms[S.activeThread]){S.room=S.activeThread;S.view='room';}
 else if(friends.length){S.room=S.activeThread=dm(friends[0]);promote(S.room);S.view='room';}
 layoutChanges.observe(root,{childList:true,subtree:true});
 oldPanel.inert=true;document.body.setAttribute('data-lumo','');
 host.hidden=false;
 api.voice()?.surface(voiceUpdate);
 render({bottom:true});
 document.fonts.ready.then(()=>{const h=$('.history');if(h&&!signal.aborted)h.scrollTop=h.scrollHeight});
 window.FrameLumoCanRestart=canRestartLumo;
 return {update,showOffer,openChannelAlert,mutedChannelInvite,receive:(id,b)=>b?.op==='channelPresence'?receivePresence(id,b):receiveChat(id,b),
  destroy,requests,friends:()=>navigate('friends')};
}catch(error){destroy();throw error;}
