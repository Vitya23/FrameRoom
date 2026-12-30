// A popup is a short-lived, opaque reference to a message in the unlocked
// store. A view can only act on the revision it was actually given.
// Keep the actual destination inside the unlocked store. A membership or
// channel change invalidates a pending group action, even during editing.
function noticeScope30(k){
 const r=rooms[k],g=r?.g==null?r:groups[r.g];
 if(!r||r.kind==='direct'||!chatStore.writable(r)||!chatStore.address(k)||
    r.g!=null&&!canSetChannelAlerts(k)||chatStore.alertsMuted(k)||deskSilenced30('g:'+g?.gid,'message'))return '';
 return JSON.stringify([chatStore.address(k),g.owner,g.version,r.people.map(i=>people[i]?.uid).sort()]);
}
function noticeDestination30(k){
 const r=rooms[k];
 return deskText30(r.g==null?r.name:groups[r.g].name+' · '+r.name,64);
}
function noticeGroupReply30(k,scope,m,author){
 const i=byUid.get(author);
 return !!scope&&scope===noticeScope30(k)&&friends.includes(i)&&m?.user===i&&
  rooms[k].people.includes(i)&&m.targets?.includes(people[SELF].uid);
}
function noticeSoundKey30(k,peer){
 const r=rooms[k],gid=(r?.g==null?r:groups[r.g])?.gid;
 return gid?'g:'+gid:peer;
}
function noticeTone30(k,peer){
 const n=deskFriends30.get(noticeSoundKey30(k,peer))?.tone;
 return Number.isInteger(n)&&n>=1&&n<=3?n:0;
}
const localFaces30=new Map();
function phoneFace30(i){
 const p=people[i],url=p&&personAvatar(p);
 if(!url||signal.aborted)return Promise.resolve('');
 const cached=localFaces30.get(i);
 if(cached?.url===url)return cached.value;
 const value=new Promise(resolve=>{
  const image=new Image(),timer=setTimeout(()=>resolve(''),900);
  image.onerror=()=>{clearTimeout(timer);resolve('');};
  image.onload=()=>{
   clearTimeout(timer);
   try{
    if(!signal.aborted&&url===personAvatar(people[i])){
     const c=document.createElement('canvas'),ctx=c.getContext('2d');
     const w=image.naturalWidth,h=image.naturalHeight,crop=Math.min(w,h);
     // Keep the native preview bound even on detailed GIFs and photos.
     for(const size of [96,72,48]){
      c.width=c.height=size;
      ctx.drawImage(image,(w-crop)/2,(h-crop)/2,crop,crop,0,0,size,size);
      const data=c.toDataURL('image/webp',.65);
      if(data.startsWith('data:image/webp;base64,')&&data.length<4200)return resolve(data);
     }
    }
   }catch{}
   resolve('');
  };
  image.src=url;
 });
 if(localFaces30.size>=64)localFaces30.delete(localFaces30.keys().next().value);
 localFaces30.set(i,{url,value});
 return value;
}
function phoneOptions30(uid,kind,key,mid,show){
 const i=byUid.get(uid),r=rooms[key||'dm'+i];
 const m=kind==='call'?null:r?.messages.findLast(v=>v.user===i&&v.id===mid);
 const scope=key?noticeScope30(key):'';
 const group=!!key&&noticeGroupReply30(key,scope,m,uid);
 return {scope,thread:key?'room:'+key:'friend:'+uid,mid,
  destination:group&&show?noticeDestination30(key):'',
  actions:show&&!!m?.unread&&(!key||group),tone:noticeTone30(key,uid),
  media:show?Promise.all([phoneFace30(i),m&&deskMediaKind30(m)==='photo'?noticeThumb30(m,()=>!signal.aborted&&m.unread&&!capture.state().active):'']):null};
}
// RemoteInput shares the exact composer transaction, including retries and
// acknowledgement after a restart. It never takes the open chat's draft.
async function phoneReply30(uid,mid,text,fromPush=false,action='reply',channelKey='',scope=''){
 if(!window.frameRoomAndroid||signal.aborted||host.hidden||!people[SELF]?.uid||api.security.snapshot().pin||
    S.share||capture.state().active||!['read','snooze','reply'].includes(action))return false;
 const state=api.state(),i=byUid.get(uid);
 if(!state.alerts||!state.phonePreview||state.me?.presence==='dnd'||!friends.includes(i)||
    people[i]?.uid!==uid||!/^[a-f0-9]{32}$/.test(mid))return false;
 if(action==='reply'&&(!state.phoneQuick||typeof text!=='string'||!text.trim()||text.length>500||
    /[\u0000-\u001f\u007f-\u009f]/.test(text)))return false;
 const key=channelKey||dm(i),r=rooms[key];
 if(!chatStore.writable(r))return false;
 const original=r.messages.findLast(row=>row.id===mid&&row.user===i);
 if(channelKey){
  if(fromPush||!state.phoneChannels||!noticeGroupReply30(key,scope,original,uid))return false;
 }else if(r.kind!=='direct'||r.dm!==i||deskSilenced30(uid,'message'))return false;
 if(original&&!original.unread||!original&&!fromPush)return false;
 if(action==='snooze'){
  if(channelKey&&r.g!=null){
   if(!chatStore.snooze(key,60))return false;
   soundPresence();refreshAlertBells();scheduleChannelAlerts();
  }else deskSetFriend30(noticeSoundKey30(channelKey,uid),{until:Date.now()+3600000});
  if(channelKey&&r.g!=null)return chatStore.commit();
  return (await deskWrite30)!==false;
 }
 if(action==='read')return !!original?.unread&&chatStore.readThrough(key,original)&&await chatStore.commit();
 const saved=await chatStore.post(key,text.trim(),null,{companion:true});
 if(!saved)return false;
 if(!signal.aborted){
  if(original?.unread)chatStore.readThrough(key,original);
  render();
 }
 return true;
}
function deskTarget30(item){
 if(!item)return null;
 let key=item.key,peer;
 if(item.kind==='message'){
  peer=byUid.get(item.from);
  if(!friends.includes(peer))return null;
  key='dm'+peer;
 }else if(item.kind!=='channel'||!noticeScope30(key)||item.scope!==noticeScope30(key))return null;
 const r=rooms[key];
 if(!chatStore.writable(r)||peer!=null&&(r.kind!=='direct'||r.dm!==peer))return null;
 const m=r.messages.findLast(row=>row.id===item.mid&&row.user!==SELF&&(peer==null||peer===row.user));
 return m?{key,m,peer}:null;
}
function deskCanPreview30(){
 return api.preferences()?.deskPreview!==false&&!api.security.snapshot().pin&&!capture.state().active;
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
 if(item.tried)return;
 item.tried=true;
 const allowed=()=>!signal.aborted&&deskNotes30.includes(item)&&deskCanPreview30()&&deskTarget30(item)?.m===m;
 const url=await noticeThumb30(m,allowed);
 if(url&&allowed()){item.thumb=url;nativeSync30();}
}
async function noticeThumb30(m,allowed){
 if(!m?.fileId||!m.file||m.file.size>chatStore.fileLimit)return '';
 let bitmap;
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
  if(url.startsWith('data:image/webp;base64,')&&url.length<3600)return url;
 }catch{}finally{bitmap?.close();}
}
function deskPayload30(item,preview){
 if(!item)return {notice:false,nid:'',name:'',body:'',noticeAvatar:'',noticeUntil:0};
 const target=deskTarget30(item);
 const author=preview&&item.kind==='channel'&&item.author&&target?.m&&target.m.user===byUid.get(item.author)&&
  friends.includes(target.m.user)?people[target.m.user]:null;
 const groupReply=!!author&&noticeGroupReply30(item.key,item.scope,target.m,item.author);
 const show=preview&&item.kind!=='channel',actions=!api.security.snapshot().pin&&!capture.state().active;
 const media=show?deskMediaKind30(target?.m):'';
 if(media==='photo')deskThumb30(item,target.m);
 const kind={voice:'Голосовое сообщение',photo:'Фото',video:'Видео',audio:'Аудио',file:'Файл'}[media];
 const caption=deskText30(target?.m.text,105);
 const text=kind?kind+(caption&&caption!==kind&&caption!==target.m.file?.name?' · '+caption:''):item.text;
 const info={
  notice:true,nid:item.nid,slot:item.slot,noticeAt:item.at,noticeUntil:item.until,noticeCount:show?item.count:1,
  label:deskText30(item.label),name:show?deskText30(item.name):author?deskText30(author.display||author.name):'',body:show?deskText30(text,160):groupReply&&item.editing?'В группу · '+noticeDestination30(item.key):'',
  noticeAvatar:deskAvatar30(item.nid,show&&(target?.peer!=null||item.kind==='missed'||item.kind==='share')?people[byUid.get(item.from)]:null),
  thumb:media==='photo'?item.thumb||'':'',media,
  canReply:(show&&target?.peer!=null||groupReply)&&(!!target.m.unread||!!item.editing),canRead:actions&&!!target?.m.unread,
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
  else if(rooms[key].g==null)deskSetFriend30(noticeSoundKey30(key),{until:Date.now()+3600000});
  else if(chatStore.snooze(key,60)){soundPresence();refreshAlertBells();scheduleChannelAlerts();}
  item.note.close();
 }else if(action==='cancelReply'){
  item.editing=item.failed=false;deskHold30(item);
 }else if(deskCanPreview30()&&(peer!=null||noticeGroupReply30(key,item.scope,m,item.author))){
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
