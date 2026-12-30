// A popup is a short-lived, opaque reference to a message in the unlocked
// store. A view can only act on the revision it was actually given.
function deskTarget30(item){
 if(!item)return null;
 let key=item.key,peer;
 if(item.kind==='message'){
  peer=byUid.get(item.from);
  if(!friends.includes(peer))return null;
  key='dm'+peer;
 }else if(item.kind!=='channel'||!canSetChannelAlerts(key)||chatStore.alertsMuted(key))return null;
 const r=rooms[key];
 if(!chatStore.writable(r)||peer!=null&&(r.kind!=='direct'||r.dm!==peer))return null;
 const m=r.messages.findLast(row=>row.id===item.mid&&row.user!==SELF&&(peer==null||peer===row.user));
 return m?{key,m,peer}:null;
}
function deskCanPreview30(){
 return api.preferences()?.deskPreview===true&&!api.security.snapshot().pin&&!capture.state().active;
}
function deskArm30(item,ms){
 clearTimeout(item.timer);item.until=Date.now()+ms;
 item.timer=setTimeout(()=>item.note.close(),ms);
}
function deskHold30(item){
 const held=item.editing||item.hover;
 if(held!==!!item.held){
  item.held=held;
  if(held)item.remaining=Math.max(800,item.until-Date.now());
  deskArm30(item,held?300000:item.remaining);
 }
 nativeSync30();
}
function deskDrop30(){
 for(const item of [...deskNotes30])item.note.close();
}
function deskMiss30(item){
 return item.kind==='missed'&&callRows().find(c=>c.sid===item.sid&&c.uid===item.from&&unreadMiss(c));
}
function deskMediaKind30(m){
 if(m?.voice)return 'voice';
 const f=m?.file||m?.offer;
 if(!f)return '';
 return chatStore.images.includes(f.type)?'photo':f.type?.startsWith('video/')?'video':f.type?.startsWith('audio/')?'audio':'file';
}
// Bound decoding before allocating a notification thumbnail. Unrecognised
// headers or oversized images still get a normal attachment notification.
function deskPhotoBox30(bytes,type){
 if(bytes.length<32||chatStore.imageType(bytes)!==type)return null;
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 let w=0,h=0;
 if(type==='image/png'){w=view.getUint32(16);h=view.getUint32(20);}
 else if(type==='image/gif'){w=view.getUint16(6,true);h=view.getUint16(8,true);}
 else if(type==='image/webp'){
  const chunk=view.getUint32(12);
  if(chunk===0x56503858){w=1+(view.getUint32(24,true)&0xffffff);h=1+(view.getUint32(27,true)&0xffffff);}
  else if(chunk===0x56503820){w=view.getUint16(26,true)&0x3fff;h=view.getUint16(28,true)&0x3fff;}
  else if(chunk===0x5650384c){const v=view.getUint32(21,true);w=1+(v&0x3fff);h=1+((v>>>14)&0x3fff);}
 }else if(type==='image/jpeg'){
  for(let i=2;i+9<=bytes.length&&bytes[i]===255;){
   if(bytes[i+1]===255){i++;continue;}
   const size=view.getUint16(i+2);
   if(size<2||i+size+2>bytes.length)break;
   if([192,193,194].includes(bytes[i+1])){
    h=view.getUint16(i+5);w=view.getUint16(i+7);break;
   }
   i+=size+2;
  }
 }
 if(!w||!h||w*h>32000000||Math.max(w,h)>16384)return null;
 const side=Math.min(w,h);
 return [Math.floor((w-side)/2),Math.floor((h-side)/2),side];
}
async function deskThumb30(item,m){
 if(item.tried||!m?.fileId||!m.file||m.file.size>chatStore.fileLimit)return;
 item.tried=true;
 let bitmap;
 const allowed=()=>!signal.aborted&&deskNotes30.includes(item)&&deskCanPreview30()&&deskTarget30(item)?.m===m;
 try{
  const file=await chatStore.file(m);
  const box=deskPhotoBox30(new Uint8Array(await file.slice(0,65536).arrayBuffer()),file.type);
  if(!box||!allowed())return;
  const [x,y,side]=box;
  bitmap=await createImageBitmap(file,x,y,side,side,{resizeWidth:64,resizeHeight:64,resizeQuality:'high'});
  if(!allowed())return;
  const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
  canvas.getContext('2d').drawImage(bitmap,0,0);
  const url=canvas.toDataURL('image/webp',.58);
  if(url.startsWith('data:image/webp;base64,')&&url.length<3600){item.thumb=url;nativeSync30();}
 }catch{}finally{bitmap?.close();}
}
function deskPayload30(item,preview){
 if(!item)return {notice:false,nid:'',name:'',body:'',noticeAvatar:'',noticeUntil:0};
 const target=deskTarget30(item);
 const show=preview&&item.kind!=='channel',actions=!api.security.snapshot().pin&&!capture.state().active;
 const media=show?deskMediaKind30(target?.m):'';
 if(media==='photo')deskThumb30(item,target.m);
 const kind={voice:'Голосовое сообщение',photo:'Фото',video:'Видео',audio:'Аудио',file:'Файл'}[media];
 const caption=deskText30(target?.m.text,105);
 const text=kind?kind+(caption&&caption!==kind&&caption!==target.m.file?.name?' · '+caption:''):item.text;
 const info={
  notice:true,nid:item.nid,noticeAt:item.at,noticeUntil:item.until,noticeCount:show?item.count:1,
  label:deskText30(item.label),name:show?deskText30(item.name):'',body:show?deskText30(text,160):'',
  noticeAvatar:deskAvatar30(item.nid,show&&(target?.peer!=null||item.kind==='missed')?people[byUid.get(item.from)]:null),
  thumb:media==='photo'?item.thumb||'':'',media,
  canReply:show&&target?.peer!=null&&(!!target.m.unread||!!item.editing),canRead:actions&&!!target?.m.unread,
  canMute:actions&&!!target,canDial:!!(show&&deskMiss30(item)&&!voiceModel?.call&&!voiceModel?.incoming),
  editing:!!item.editing,pending:!!item.sending,held:!!item.held,failed:!!item.failed
 };
 info.noticeLines=nativeNoticeLines30({...info,tight:nativePrefs30.density==='tight'});
 return info;
}
function deskPrepare30(quiet,preview){
 for(const item of [...deskNotes30]){
  const needs=item.kind==='message'||item.kind==='channel';
  const target=needs&&deskTarget30(item);
  if(quiet||!deskAllows30(item.kind)||deskSilenced30(item.from,item.kind)||Date.now()>=item.until||
    needs&&(!target||!target.m.unread&&!item.editing)||item.editing&&!preview||
    deskReading30(item.kind,item)||item.kind==='missed'&&!deskMiss30(item))item.note.close();
 }
}
async function deskAction30(item,action,text=''){
 if(!item||!deskNotes30.includes(item)||host.hidden||signal.aborted||!people[SELF]?.uid||
    Date.now()>=item.until||nativeQuiet30()||!deskAllows30(item.kind)||deskSilenced30(item.from,item.kind))return;
 if(action==='hideNotice'){item.note.close();return;}
 if(action==='hover'||action==='resume'){
  item.hover=action==='hover';deskHold30(item);return;
 }
 if(item.sending)return;
 if(action!=='open'&&(api.security.snapshot().pin||capture.state().active))return;
 const target=deskTarget30(item);
 if(action==='open'){
  if(item.kind==='message'&&!target)return;
  if(item.kind!=='message')item.note.onclick?.();
  nativeOpenMessage30(item);item.note.close();return;
 }
 if(action==='redial'){
  const c=deskMiss30(item),peer=byUid.get(c?.uid);
  if(!c||!deskCanPreview30()||!friends.includes(peer)||voiceModel?.incoming||voiceModel?.call||dialog.open||recording||S.writing)return;
  item.note.close();acknowledgeMissedCall(c.uid,c.sid);requestCall(dm(peer));return;
 }
 if(!target)return;
 const {key,m,peer}=target;
 if(action==='read'){
  if(chatStore.readThrough(key,m))item.note.close();
 }else if(action==='snooze'){
  if(peer!=null)deskSetFriend30(item.from,{until:Date.now()+3600000});
  else if(chatStore.snooze(key,60)){soundPresence();refreshAlertBells();scheduleChannelAlerts();}
  item.note.close();
 }else if(action==='cancelReply'){
  item.editing=item.failed=false;deskHold30(item);
 }else if(peer!=null&&deskCanPreview30()){
  if(action==='edit'&&m.unread){
   item.editing=true;deskHold30(item);
  }else if(action==='reply'&&item.editing&&text.trim()&&text.length<=500&&!/[\u0000-\u001f\u007f]/.test(text)){
   item.sending=true;item.failed=false;nativeSync30();
   try{
    // This path enters the same sealed queue as the composer, without its
    // draft attachment, reply selection, mention state or link lookups.
    if(await chatStore.post(key,text.trim(),null,{companion:true})){
     if(!signal.aborted){item.note.close();chatStore.readThrough(key,m);render();}
     return;
    }
   }catch{}
   item.sending=false;item.failed=true;nativeSync30();
  }
 }
}
