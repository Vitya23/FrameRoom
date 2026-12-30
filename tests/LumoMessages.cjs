// No app, real profile, network or devices. Run with node tests/LumoMessages.cjs
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const crypto=require('node:crypto').webcrypto;
const read=file=>fs.readFileSync(path.join(__dirname,'../app/lumo',file+'.js'),'utf8');
const source=['data','fr-icons','app','conversations','group-protocol','roles-ui','messages','channel-files','archive','attachments','profile-cloud','push','mentions','messenger','channels','channel-alerts'].map(read).join('\n');
// Only the simulated clients see this clock. The runner, queue and
// IndexedDB mock retain their real timers.
class ClientDate extends Date {static now(){return this.instant??Date.now();}}
const create=new Function('api','indexedDB','crypto','document','window','innerWidth','root','navigator','MediaRecorder','Date','FrameVoiceAudio','stopMicCheck',[
 "const signal=new AbortController().signal,render=()=>{},toast=api.toast,ICONS={},ASSETS={};",
 'const heading30=()=>"",directViewer30=()=>false,chatKey30=(a,ic)=>frIcon(ic),applyStyles=()=>{},personAvatar=()=>"",soundMention=api.mention,soundChannelMessage=api.message;',
 'const listen=()=>{},roomOpen=()=>false,stream=()=>null,inCall=()=>false,joinWithMic=()=>true,voiceUids=()=>[];',
 // These fixtures exercise full desktop chats. Compact contacts use a different transport.
 'const frMobile=false,surfaceCall=()=>false,meshOnly=false,meshRoom=()=>false,meshPerson=()=>false,foregroundCues=()=>true;',
 'function promote(k){const i=recent.indexOf(k);if(i>=0)recent.splice(i,1);recent.unshift(k);}',
].join('\n')+'\n'+source+'\n'+
 'function groupVoiceChanged30(){} return {backgroundDelivery,messageStatus,updateContacts,S,rooms,groups,uid:byUid,dm,addGroupChat,markRead,initMessages,chatOnline,destroyMessages,receiveChat,chatStore,chatAddress,chatLookup,syncGroup,updateMembersForChat,canManageGroup,recent,chatPanel,beginRecording,resetRecording,finishRecording,mentions,mentionBadge,people,saveDraft,extraAction,updateCategory,moveChannel,toggleCategory,channelSections,validateHistoryCatalog};');
const dbs=new Map(),clients=new Map(),ids=['a','b','c','d'].map(x=>x.repeat(32));
const [a,b,c,d]=ids;
const secrets=new Map(ids.map(id=>[id,crypto.getRandomValues(new Uint8Array(32))]));
const contacts=new Map([[a,[b,c,d]],[b,[d,a]],[c,[a]],[d,[b,a]]]);
const online=new Set(ids),problems=[],packets=[],pings=[],channelSounds=[],notices=[];
let holdWrite;
function database(id){
 const records=dbs.get(id)||new Map();dbs.set(id,records);
 const db={
  close(){},
  transaction(store,mode){
   const batch=new Map();
   const tx={
    finish(){for(const [k,v] of batch)records.set(k,v);tx.oncomplete();},
    objectStore:()=>({
     get(k){const r={result:structuredClone(records.get(k))};queueMicrotask(()=>r.onsuccess());return r;},
     put(v,k){batch.set(k,structuredClone(v));}
    })
   };
   if(mode==='readwrite'){
    if(holdWrite)holdWrite(tx);
    else queueMicrotask(()=>tx.finish());
   }
   return tx;
  }
 };
 return {open(){const r={result:db};queueMicrotask(()=>r.onsuccess());return r;}};
}
let mediaInput,stops=0;
const devices={mediaDevices:{getUserMedia:()=>mediaInput}};
const stream=()=>{const track={stop(){stops++;}};return {getTracks:()=>[track],getAudioTracks:()=>[track]};};
// The capture session owns its tracks, even if permission arrives after
// cancellation. Real audio processing is exercised by VoiceMonitor.
class NoteAudio {
 static current(){return {micVolume:100};}
 constructor({purpose,initial}){assert.equal(purpose,'note');assert.equal(initial.ptt,false);}
 async enable(){
  this.local={out:{stream:await devices.mediaDevices.getUserMedia()}};
  if(this.closed){this.close();return false;}
  return true;
 }
 close(){
  this.closed=true;
  this.local?.out.stream.getTracks().forEach(t=>t.stop());this.local=null;
 }
}
class Recorder {
 static isTypeSupported(){return true;}
 start(){this.state='recording';}
 stop(){this.state='inactive';this.ondataavailable({data:new Blob(['voice'])});queueMicrotask(()=>this.onstop());}
}
const doc={MediaRecorder:Recorder,addEventListener(){},hidden:false,hasFocus:()=>!doc.hidden,querySelector:s=>{
 if(s==='#dialog')return {open:false,querySelector:()=>null};
 if(s==='#compose')return doc.activeElement;
 if(s==='#mentionList')return doc.menu;
 if(s!=='.history'&&!s.startsWith('#m-'))return null;
 return {dataset:{},getClientRects:()=>[1],addEventListener(){},getBoundingClientRect:()=>({top:0,bottom:80})};
}};
function refresh(id){
 clients.get(id).updateContacts({me:{id,name:id[0]},online:true,
  people:contacts.get(id).map(p=>({id:p,state:'friend',name:p[0],online:online.has(p)}))});
}
let dropped=false,filterPacket;
const paths=new Map();
async function make(id,secret=secrets.get(id),relay,extra={}){
 const win=relay?Object.assign(Object.create(doc),{FramePush:relay}):doc;
 const x=create({...extra,chatPath:peer=>paths.get(id+peer),chatWatch:(_,path)=>path?.watch,chatParallel:peer=>!!paths.get(id+peer)?.parallel,voice:()=>null,state:()=>({}),secret:async()=>secret,toast:m=>problems.push(m),mention:key=>pings.push([id,key]),
  message:key=>channelSounds.push([id,key]),notifyChannel:(...args)=>notices.push([id,...args]),send:(peer,data)=>{
  assert(contacts.get(id).includes(peer),'unapproved transport');
  const copy=JSON.parse(JSON.stringify(data));
  assert(JSON.stringify(copy).length<16384);
  if(!online.has(peer)||!clients.has(peer))return false;
  packets.push({from:id,to:peer,data:copy});
  if(filterPacket?.(id,peer,copy))return true;
  if(!dropped&&copy.op==='ack'){dropped=true;return true;}
  queueMicrotask(()=>clients.get(peer).receiveChat(id,copy));return true;
 }},database(id),crypto,doc,win,1400,doc,devices,Recorder,ClientDate,NoteAudio,()=>{});
 const offer=x.backgroundDelivery.offer;
 x.backgroundDelivery.offer=(q,connected)=>{
  assert.equal(q.body.a,'','Group or channel reached push');
  assert.equal(q.body.kind,'message');
  return offer(q,connected);
 };
 clients.set(id,x);refresh(id);await x.initMessages();return x;
}
const sleep=n=>new Promise(ok=>setTimeout(ok,n));
async function wait(f){
 for(let i=0;i<250;i++){if(f())return;await sleep(15);}
 assert.fail('Timeout '+String(f)+' '+problems.join(', '));
}
const last=(x,k)=>x.rooms[k]?.messages.at(-1);
const post=(x,k,text,file,details)=>{x.S.room=k;return x.chatStore.post(k,text,file,details);};
function editor(x,k){
 x.S.room=k;
 const menu=doc.menu={children:[],scrollTop:0,clientHeight:180,addEventListener(){},replaceChildren(){this.children=[];},
  set innerHTML(s){
   this.markup=s;
   this.children=Array.from(s.matchAll(/id="(mention-\d+)"/g),([,id],n)=>({
    id,offsetTop:n*44,offsetHeight:44,setAttribute(k,v){this[k]=v;}
   }));
  }};
 const el=doc.activeElement={style:{},scrollHeight:20,value:x.S.drafts[k]||'',
  addEventListener(name,fn){this[name]=fn;},setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},
  setRangeText(s,i,j){
   this.value=this.value.slice(0,i)+s+this.value.slice(j);
   this.selectionStart=this.selectionEnd=i+s.length;
  }};
 el.selectionStart=el.selectionEnd=el.value.length;
 x.mentions.render(el);
 function type(value,start=0,end=el.value.length,inputType='insertText'){
  el.selectionStart=start;el.selectionEnd=end;el.beforeinput({inputType,data:value});
  el.setRangeText(value,el.selectionStart,el.selectionEnd);x.saveDraft(el);
 }
 function key(key){
  let prevented=false;
  const result=x.mentions.key({key,preventDefault(){prevented=true;},stopPropagation(){}},el);
  assert.equal(result,prevented);return result;
 }
 return {menu,el,type,key,done(){delete doc.activeElement;delete doc.menu;return el.value;}};
}
async function checkCategories(A,B,addr){
 const owner=A.groups[0],member=B.groups[0],remoteKey=B.chatLookup(addr);
 const caughtUp=()=>member.version===owner.version;
 assert.equal(member.categories.length,0); // 2.3.3 manifest without category fields
 assert(!B.updateCategory(member,'','Не владелец'));
 A.rooms.stage={name:'Зал',g:0,people:[],voice:[],messages:[],kind:'voice',friendsOpen:true};
 A.rooms.extra={name:'Новости',g:0,people:[],voice:[],messages:[],kind:'text'};
 owner.channels.push('stage','extra');
 assert(A.syncGroup(0));await wait(caughtUp);
 const stageAddress=A.chatAddress('stage'),remoteStage=B.chatLookup(stageAddress);
 assert(A.moveChannel('extra','','test'));await wait(caughtUp);
 assert.equal(B.rooms[member.channels[0]].name,'Новости');
 assert(A.updateCategory(owner,'','Игры'));
 const first=owner.categories[0].id;
 assert(A.updateCategory(owner,'','Друзья'));await wait(caughtUp);
 const second=owner.categories[1].id;
 assert(!A.updateCategory(owner,'','иГРЫ'));
 assert(!A.moveChannel('stage','not-a-category'));
 assert(!B.moveChannel(remoteKey,first));assert(!B.syncGroup(0));
 assert(A.moveChannel('test',first));assert(A.moveChannel('stage',first,'test'));
 await wait(caughtUp);
 const inside=()=>member.channels.filter(k=>B.rooms[k].category===first);
 assert.deepEqual(inside(),[remoteStage,remoteKey]);
 assert(A.moveChannel('test',first,'stage'));await wait(caughtUp);
 assert.deepEqual(inside(),[remoteKey,remoteStage]);
 assert.equal(B.rooms[remoteStage].kind,'voice');assert(B.rooms[remoteStage].friendsOpen);
 assert.equal(B.rooms[remoteKey].kind,'text');
 const before=owner.version;
 B.toggleCategory(member,first);
 assert.equal(member.version,before);
 assert(!owner.collapsed?.includes(first));
 assert(A.updateCategory(owner,first,'<Турнир>'));await wait(caughtUp);
 assert.deepEqual(member.collapsed,[first]);
 const markup=B.channelSections(member,true);
 assert(markup.includes('&lt;Турнир&gt;')&&!markup.includes('<Турнир>'));
 assert(!markup.includes('data-do="editCategory"')&&!markup.includes('draggable="true"'));
 assert(!markup.includes('Зал'));assert(A.channelSections(owner,false).includes('Зал'));
 const manifest=packets.filter(p=>p.to===b&&p.data.body?.gid===owner.gid&&p.data.body.version===owner.version).at(-1).data.body;
 assert(!Object.hasOwn(manifest,'collapsed'));
 for(const [from,change] of [[d,()=>{}],[a,m=>m.categories.push(m.categories[0])],
   [a,m=>m.categories[0].id='x'],[a,m=>m.categories[0].name=''],[a,m=>m.channels[0].category=2],
   [a,m=>m.channels[0].category=-1],[a,m=>m.channels[0].category='0'],
   [a,m=>m.channels.find(c=>c.id===A.rooms.test.cid).kind='voice']]){
  const body=structuredClone(manifest);body.version++;change(body);
  await B.receiveChat(from,{op:'begin',tag:A.chatStore.nonce(),body});
  assert.equal(member.version,owner.version);assert.deepEqual(inside(),[remoteKey,remoteStage]);
 }
 assert(A.moveChannel('stage',second));assert(A.updateCategory(owner,first,null));await wait(caughtUp);
 assert.deepEqual(member.collapsed,[]);assert.equal(B.rooms[remoteKey].category,undefined);
 assert.equal(B.rooms[remoteStage].category,second);
 assert.equal(B.chatLookup(addr),remoteKey);assert.equal(B.chatLookup(stageAddress),remoteStage);
 assert.equal(last(B,remoteKey).text,'Из канала');
 A.toggleCategory(owner,second);
 assert(A.updateCategory(owner,second,'Остальные'));await wait(caughtUp);
 assert.deepEqual(member.collapsed,[]);
 return second;
}
async function checkMentions(A,B,C){
 const group=A.addGroupChat('Метки',[A.uid.get(b),A.uid.get(c)]),address=A.chatAddress(group);
 await wait(()=>B.chatLookup(address)&&C.chatLookup(address));
 const gb=B.chatLookup(address),gc=C.chatLookup(address);
 const whoA=B.uid.get(a),whoC=B.uid.get(c);
 const e=editor(B,gb);
 e.type('почта@example.org');assert(e.menu.hidden);
 e.type('@c',0,e.el.value.length,'insertFromPaste');
 assert(e.menu.hidden);assert(!e.key('Enter'));assert(!B.mentions.draft(gb));
 e.type('После');e.type('@c',0,0);assert(e.key('Enter'));assert.equal(e.el.value,'@c После');
 e.type('@');assert.equal(e.menu.children.length,2);
 assert(e.key('Escape'));assert(e.menu.hidden);
 e.type('@a');assert.equal(e.menu.children.length,1);assert(e.key('Tab'));
 assert.equal(e.el.value,'@a ');
 e.type(',',e.el.value.length);assert.equal(e.el.value,'@a,');assert.equal(B.mentions.draft(gb)[0].id,a);
 e.type('@a');assert(e.key('Tab'));e.type(',',e.el.value.length,e.el.value.length,'insertFromPaste');
 assert.equal(e.el.value,'@a ,');
 e.type('@a');assert(e.key('Tab'));e.type(' ',e.el.value.length);e.type('!',e.el.value.length);
 assert.equal(e.el.value,'@a  !');
 B.people[whoA].display=B.people[whoC].display='Оля';
 e.type('@Ол');assert.equal(e.menu.children.length,2);assert(e.key('ArrowDown'));assert(e.key('Enter'));
 assert.equal(e.el.value,'@Оля#cccccccc ');
 e.type('@',e.el.value.length);B.extraAction('mention',String(whoA));
 assert.equal(e.el.value,'@Оля#cccccccc @Оля#aaaaaaaa ');
 e.type('',0,14);assert.equal(B.mentions.draft(gb).length,1);
 assert.equal(B.mentions.draft(gb)[0].id,a);
 e.type('🟢 ',0,0);assert.equal(B.mentions.draft(gb)[0].at,3);
 e.type('!',5,6);assert(!B.mentions.draft(gb));
 B.people[whoA].display='a';B.people[whoC].display='c';
 e.type('  <img> 🦊 @c');assert(e.key('Enter'));
 e.type('@',e.el.value.length);B.extraAction('mention',String(whoC));
 assert(await post(B,gb,e.done()));
 await wait(()=>pings.length===1);
 const delivered=last(C,gc);
 assert.equal(delivered.text,'<img> 🦊 @c @c');
 assert.deepEqual(pings,[[c,b+delivered.id]]);
 assert.equal(delivered.mentions.length,2);
 assert(C.mentionBadge(gc).includes('>@</span>')&&C.mentionBadge(gc).includes('Упоминания · 1'));assert(!A.mentionBadge(group)&&!B.mentionBadge(gb));
 const html=C.mentions.html(delivered);assert(html.includes('mention-self')&&html.includes('&lt;img&gt;')&&!html.includes('<img>'));
 assert(!A.mentions.html(last(A,group)).includes('mention-self'));
 const copy=packets.find(v=>v.to===c&&v.data.body?.id===delivered.id).data;
 const replay=async changes=>C.receiveChat(a,{...copy,tag:C.chatStore.nonce(),body:{...copy.body,...changes}});
 await C.receiveChat(a,copy);await replay({});
 assert.equal(C.rooms[gc].messages.length,1);assert.equal(pings.length,1);
 C.S.room=gc;C.markRead();assert(!C.mentionBadge(gc));
 // A pasted name, a malformed range, an unrelated or unknown target and
 // text addressing somebody else are normal text, never audio alerts.
 for(const mentions of [undefined,[{at:0,n:2,id:d}],[{at:-1,n:3,id:c}],[{at:0,n:2,id:c}]]){
  await replay({id:C.chatStore.nonce(),text:'@a',mentions});
  assert(!last(C,gc).mentions);
 }
 await replay({id:C.chatStore.nonce(),at:Date.now()-600000});
 assert(C.mentionBadge(gc));assert.equal(pings.length,1);
 online.delete(c);refresh(a);A.chatOnline();
 const queued=editor(B,gb);queued.type('Позже @c');queued.key('Enter');
 assert(await post(B,gb,queued.done()));
 await wait(()=>last(A,group)?.text==='Позже @c');
 online.add(c);refresh(a);A.chatOnline();
 await wait(()=>last(C,gc)?.text==='Позже @c');
 assert.equal(pings.length,1);assert(C.mentionBadge(gc).includes('Упоминания · 2'));
 const notify=editor(B,gb);notify.type('@a');notify.key('Enter');
 assert(await post(B,gb,notify.done()));await wait(()=>pings.length===2);
 assert.equal(pings[1][0],a);assert(A.mentionBadge(group));
 const draft=editor(A,group);draft.type('Черновик @c');draft.key('Tab');draft.done();
 return {group,packet:packets.find(p=>p.to===a&&p.data.body?.id===last(A,group).id).data};
}
async function checkChannelAlerts(A,B,addr){
 const key='test',other=B.chatLookup(addr),local=A.chatStore,remote=B.chatStore;
 const initialPings=pings.length;
 assert.equal(channelSounds.length,0);assert.equal(notices.length,0);
 assert.equal(local.alertMode(key),'mentions');assert.equal(remote.alertMode(other),'mentions');
 assert.equal(local.setAlertMode('missing','all'),false);
 assert.equal(local.setAlertMode(A.dm(A.uid.get(b)),'all'),false);
 assert.equal(local.setAlertMode(key,'unknown'),false);
 assert.equal(local.alertMode(key),'mentions');
 async function deliver(text,mention=false){
  if(mention){
   const e=editor(B,other);e.type(text+' @a');assert(e.key('Enter'));text=e.done();
  }
  assert(await post(B,other,text));
  const id=last(B,other).id;
  await wait(()=>last(B,other).delivered.includes(a));
  assert.equal(last(A,key).id,id);
  return packets.find(p=>p.to===a&&p.data.body?.id===id&&p.data.body.kind==='message').data;
 }
 await deliver('Только упоминания');
 assert.equal(channelSounds.length,0);assert.equal(pings.length,initialPings);
 await deliver('По умолчанию',true);
 assert.deepEqual(pings.at(-1),[a,b+last(A,key).id]);assert.equal(pings.length,initialPings+1);
 assert.equal(channelSounds.length,0);
 const version=A.groups[0].version;
 assert(local.setAlertMode(key,'all'));assert(local.setAlertMode('stage','silent'));
 assert.equal(A.groups[0].version,version);assert.equal(local.alertMode('extra'),'mentions');
 assert.equal(remote.alertMode(other),'mentions');
 assert(remote.setAlertMode(other,'silent'));
 assert(A.syncGroup(0));await wait(()=>B.groups[0].version===A.groups[0].version);
 assert.equal(remote.alertMode(other),'silent');assert.equal(local.alertMode(key),'all');
 assert.equal(remote.alertMode(B.chatLookup(A.chatAddress('stage'))),'mentions');
 const manifest=packets.find(p=>p.to===b&&p.data.body?.gid===A.groups[0].gid&&p.data.body.version===A.groups[0].version).data.body;
 assert(!/alertMode|"silent"|"all"/.test(JSON.stringify(manifest)));
 doc.hidden=true;
 const plain=await deliver('Текст не должен попасть в уведомление');
 assert.equal(channelSounds.length,1);assert.equal(channelSounds[0][0],a);
 assert.deepEqual(notices,[[a,key]]);
 doc.hidden=false;
 const tagged=await deliver('В режиме всех сообщений',true);
 assert.equal(pings.length,initialPings+2);assert.deepEqual(pings.at(-1),[a,b+tagged.body.id]);
 assert.equal(channelSounds.length,1);assert.equal(notices.length,1);
 for(const packet of [plain,tagged]){
  await A.receiveChat(b,packet);
  await A.receiveChat(b,{...packet,tag:local.nonce()});
 }
 const unread=A.S.unread[key];
 assert(local.setAlertMode(key,'silent'));
 doc.hidden=true;
 await deliver('Тихое сообщение');await deliver('Тихое упоминание',true);
 assert.equal(A.S.unread[key],unread+2);assert(A.mentionBadge(key).includes('Упоминания · 3'));
 assert(local.setAlertMode(key,'mentions'));assert.equal(local.alertMode(key),'mentions');
 assert(local.setAlertMode(key,'all'));
 // Historic packets and a freshly delivered offline queue must be quiet,
 // including ordinary messages with no mention metadata.
 await A.receiveChat(b,{...plain,tag:local.nonce(),body:{...plain.body,id:local.nonce(),at:Date.now()-600000}});
 // Disconnect both control endpoints. Otherwise a receipt sent at the
 // moment of the outage can lose its ACK and wait for the retry timer.
 online.delete(a);online.delete(b);refresh(a);A.chatOnline();refresh(b);B.chatOnline();
 assert(await post(B,other,'Ждало подключения'));
 online.add(a);online.add(b);refresh(a);A.chatOnline();refresh(b);B.chatOnline();
 await wait(()=>last(B,other).delivered.includes(a));
 assert.equal(last(A,key).text,'Ждало подключения');
 doc.hidden=false;
 assert.equal(pings.length,initialPings+2);assert.equal(channelSounds.length,1);assert.equal(notices.length,1);
 return {plain,tagged,unread:A.S.unread[key]};
}
function checkMuteClock(store,gid,k){
 const start=Date.now();
 try{
  for(const minutes of [15,60,480,1440]){
   ClientDate.instant=start;
   const expiry=start+minutes*60000;
   assert(store.muteGroup(gid,minutes));assert.equal(store.groupMuteUntil(gid),expiry);
   assert(store.snooze(k,minutes));assert.equal(store.snoozeUntil(k),expiry);
   ClientDate.instant=expiry-1;
   assert(store.alertsMuted(k));assert(store.alertsMuted('extra'));
   ClientDate.instant=expiry;
   assert.equal(store.groupMuteUntil(gid),0);assert.equal(store.snoozeUntil(k),0);
   assert(!store.alertsMuted(k));assert(!store.alertsMuted('extra'));
  }
 }finally{
  delete ClientDate.instant;
  store.muteGroup(gid,0);store.snooze(k,0);
 }
}
const alertCounts=()=>[pings.length,channelSounds.length,notices.length];
async function checkGroupAlerts(A,B,addr){
 const local=A.chatStore,remote=B.chatStore,g=A.groups[0],other=B.chatLookup(addr),peer=B.groups[B.rooms[other].g];
 const version=g.version,order=[...g.channels],dm=A.dm(A.uid.get(b));
 assert.equal(local.groupMuteUntil(g.id),0);assert(!local.alertsMuted('test'));
 assert(local.alertsMuted('stage')); // its individual mode is silent
 assert.equal(local.pinChannel(dm,true),false);assert.equal(local.snooze(dm,-1),false);
 assert.equal(local.pinChannel('missing',true),false);
 assert.equal(local.pinChannel('test',1),false);
 assert.equal(local.muteGroup(String(g.id),15),false);
 assert.equal(local.muteGroup(g.id+50,15),false);
 for(const duration of [-2,2,16,NaN,'15']){
  assert.equal(local.muteGroup(g.id,duration),false);
  assert.equal(local.snooze('test',duration),false);
 }
 checkMuteClock(local,g.id,'test');
 assert(local.pinChannel('test',true));assert(local.pinChannel('test',true));
 assert(A.rooms.test.pinnedChannel);assert(!B.rooms[other].pinnedChannel);
 assert(local.pinChannel('test',false));assert(!A.rooms.test.pinnedChannel);
 assert(local.pinChannel('extra',true));assert(local.setAlertMode('extra','all'));
 assert(local.muteGroup(g.id,-1));assert(local.muteGroup(g.id,-1));
 assert.equal(local.groupMuteUntil(g.id),-1);assert.equal(remote.groupMuteUntil(peer.id),0);
 assert(local.alertsMuted('test'));assert(local.alertsMuted('extra'));
 assert.equal(g.version,version);assert.deepEqual(g.channels,order);
 const remoteStage=B.chatLookup(A.chatAddress('stage'));
 assert(remote.pinChannel(remoteStage,true));assert(remote.snooze(remoteStage,-1));
 const changed=async()=>{
  assert(A.syncGroup(g.id));await wait(()=>peer.version===g.version);
  const body=packets.find(p=>p.to===b&&p.data.body?.gid===g.gid&&p.data.body.version===g.version).data.body;
  for(const obj of [body,...body.channels])assert(!Object.keys(obj).some(k=>/alert|mute|pin|snooze/i.test(k)));
  assert.equal(peer.name,g.name);assert(B.rooms[remoteStage].pinnedChannel);
  assert.equal(remote.snoozeUntil(remoteStage),-1);assert(!A.rooms.stage.pinnedChannel);
 };
 // Rename the group and add a channel after the pause starts. IDs, not
 // names or the channel list at mute time, determine its scope.
 g.name='Команда на вечер';g.channels.push('future');
 A.rooms.future={g:g.id,name:'Планы',people:[],voice:[],messages:[],kind:'text'};
 await changed();
 const future=B.chatLookup(A.chatAddress('future'));
 assert(future);assert(local.alertsMuted('future'));assert(!remote.alertsMuted(future));
 assert.equal(local.alertMode('future'),'mentions');assert(local.setAlertMode('future','all'));
 assert(local.alertsMuted('future'));assert(A.rooms.extra.pinnedChannel);
 async function send(k,text,tagged=false){
  const remoteKey=B.chatLookup(A.chatAddress(k));
  if(tagged){
   const e=editor(B,remoteKey);e.type(text+' @a');assert(e.key('Enter'));text=e.done();
  }
  assert(await post(B,remoteKey,text));
  const id=last(B,remoteKey).id;
  await wait(()=>last(B,remoteKey).delivered.includes(a));
  assert.equal(last(A,k).id,id);assert(last(A,k).unread);
 }
 const before=alertCounts();doc.hidden=true;
 for(const k of ['extra','future']){
  await send(k,'Обычное сообщение');await send(k,'Упоминание',true);
  assert.equal(A.S.unread[k],2);assert(A.mentionBadge(k).includes('Упоминания · 1'));
 }
 assert.deepEqual(alertCounts(),before);
 assert(local.snooze('extra',-1));assert.equal(local.snoozeUntil('extra'),-1);
 assert(local.muteGroup(g.id,0));assert.equal(local.groupMuteUntil(g.id),0);
 assert(local.alertsMuted('stage'));assert(local.alertsMuted('extra'));assert(!local.alertsMuted('future'));
 await send('extra','Индивидуальная пауза',true);assert.deepEqual(alertCounts(),before);
 assert(local.snooze('extra',0));assert(!local.alertsMuted('extra'));
 await send('extra','Возобновление');await send('future','Снова слышно',true);
 assert.deepEqual(alertCounts(),[before[0]+1,before[1]+1,before[2]+2]);
 assert.deepEqual(notices.slice(-2),[[a,'extra'],[a,'future']]);
 doc.hidden=false;
 assert(local.snooze('extra',-1));assert(local.muteGroup(g.id,-1));
 assert(remote.muteGroup(peer.id,60));const remoteDeadline=remote.groupMuteUntil(peer.id);
 g.name='Снова вместе';await changed();
 assert.equal(remote.groupMuteUntil(peer.id),remoteDeadline);assert.equal(local.groupMuteUntil(g.id),-1);
 return alertCounts();
}
async function checkRaces(){
 const client=await make(a),store=client.chatStore,k=client.dm(client.uid.get(b));
 clients.set(b,{receiveChat(){},destroyMessages(){}});
 const body={kind:'message',id:store.nonce(),a:'',at:Date.now(),text:'Два пути',author:b,targets:[a]};
 const tag=store.nonce();
 let resume;
 holdWrite=tx=>{holdWrite=null;resume=()=>tx.finish();};
 let settled=false;
 const direct=client.receiveChat(b,{op:'begin',tag,body},true);
 const mailbox=store.receiveQueued(b,tag,body).then(ok=>{settled=true;return ok;});
 await wait(()=>resume);
 assert(!settled&&!packets.some(p=>p.data.op==='ack'));
 resume();
 assert(await direct&&await mailbox);
 assert.equal(packets.filter(p=>p.data.op==='ack'&&p.data.tag===tag).length,1);
 assert.equal(client.rooms[k].messages.length,1);
 assert(last(client,k).unread,'Delivery cannot imply read');
 assert(!await store.receiveQueued(b,tag,{...body,id:store.nonce()}),'Tag replay must not confirm a different message');
 await store.commit();await client.destroyMessages();
 const restored=await make(a);
 assert(await restored.chatStore.receiveQueued(b,tag,body));
 const rows=restored.rooms[restored.dm(restored.uid.get(b))].messages;
 assert.equal(rows.length,1);
 const retryTag=store.nonce(),retryBody={...body,id:store.nonce()};
 let abort;
 holdWrite=tx=>{holdWrite=null;abort=()=>tx.onabort();};
 const before=dbs.get(a).get(a+'/catalog');
 const receive=()=>restored.chatStore.receiveQueued(b,retryTag,retryBody);
 const pair=[receive(),restored.receiveChat(b,{op:'begin',tag:retryTag,body:retryBody},true)];
 await wait(()=>abort);abort();
 assert.deepEqual(await Promise.all(pair),[false,false]);
 assert.match(problems.pop(),/не сохранена/);
 assert.equal(before,dbs.get(a).get(a+'/catalog'));
 const acks=()=>packets.filter(p=>p.data.op==='ack'&&p.data.tag===retryTag).length;
 assert.equal(acks(),0);
 assert(await receive());assert.equal(acks(),1);assert.equal(rows.length,2);
 assert.notEqual(before,dbs.get(a).get(a+'/catalog'));
 await restored.destroyMessages();
 console.log('PASS aborted transaction with two deliveries has no ACK until a durable retry');
 dbs.delete(a);clients.clear();packets.length=0;dropped=false;
 console.log('PASS simultaneous direct and mailbox replay wait for one encrypted commit and preserve unread state');
}
async function checkQuickReconnect(){
 const sender=await make(a),dest=await make(b),k=sender.dm(sender.uid.get(b)),other=dest.dm(dest.uid.get(a));
 online.delete(b);refresh(a);sender.chatOnline();
 assert(await sender.chatStore.post(k,'Быстрый ответ после разрыва',null,{companion:true}));
 const id=last(sender,k).id;assert.equal(sender.chatStore.queued(b),1);
 await sender.destroyMessages();
 const reopened=await make(a);
 assert.equal(reopened.chatStore.queued(b),1);
 online.add(b);refresh(a);reopened.chatOnline();
 await wait(()=>last(dest,other)?.id===id&&reopened.chatStore.queued(b)===0);
 reopened.chatOnline();await sleep(80);
 assert.equal(dest.rooms[other].messages.filter(row=>row.id===id).length,1);
 await reopened.destroyMessages();await dest.destroyMessages();
 dbs.clear();paths.clear();clients.clear();packets.length=0;dropped=false;
 console.log('PASS quick reply queued offline, encrypted restart and reconnect deliver the same message ID once');
}
async function checkColdRetry(){
 const sent=[],endpoint='https://frameroom.invalid';
 const cap={endpoint,target:'c'.repeat(64),key:'d'.repeat(64),grant:'e'.repeat(64)};
 const relay={endpoint,request:r=>{
  sent.push(r);
  return sent.length===1?new Promise(()=>{}):Promise.resolve({ok:true,state:'pending'});
 }};
 online.delete(b);
 const load=async first=>{
  const x=await make(a,secrets.get(a),relay);
  if(first)await x.chatStore.pushData(new TextEncoder().encode(JSON.stringify({routes:{[b]:cap},inbound:{}})));
  await x.backgroundDelivery.init();
  return x;
 };
 const stop=async x=>{x.backgroundDelivery.destroy();await x.destroyMessages();};
 let x=await load(true);
 assert(await post(x,x.dm(x.uid.get(b)),'Перезапуск после записи'));
 await wait(()=>sent.length===1);await stop(x);
 x=await load(false);await wait(()=>sent.length===2);
 assert.deepEqual(sent[0],sent[1],'A restart must reuse the exact sealed request');
 const room=x.dm(x.uid.get(b));await wait(()=>last(x,room)?.sent);
 assert(!last(x,room).delivered.length);await stop(x);
 x=await load(false);await sleep(850);
 assert.equal(sent.length,2,'No polling or retransmission after relay acceptance');
 assert.equal(x.chatStore.queued(b),1);
 await stop(x);online.add(b);dbs.delete(a);clients.clear();packets.length=0;dropped=false;
 console.log('PASS restart after lost response reuses ciphertext and ID, pending stays undelivered and consumes no more sends');
}
async function checkWriteBarrier(){
 const A=await make(a),store=A.chatStore,acks=[],holds=[];
 const receive=text=>A.receiveChat(b,{op:'begin',tag:store.nonce(),
  body:{kind:'message',id:store.nonce(),a:'',at:Date.now(),text,author:b,targets:[a]}},true,m=>acks.push(m));
 holdWrite=tx=>holds.push(tx);
 const first=receive('Один');
 await wait(()=>holds.length===1);
 const later=receive('Два');
 assert.equal(acks.length,0);holds[0].finish();
 await wait(()=>holds.length===2);
 assert(await first);assert.equal(acks.length,1,'committed row must not wait for the next write');
 holdWrite=null;holds[1].onabort();
 assert.equal(await later,false);
 assert.match(problems.pop(),/не сохранена/);
 assert.equal(acks.length,1,'no ACK for a later failed transaction');
 await A.destroyMessages();dbs.clear();clients.clear();packets.length=0;
 console.log('PASS durable individual ACK while subsequent write stalls and aborts');
}
async function checkBatch(){
 const A=await make(a),k=A.dm(A.uid.get(b)),store=A.chatStore,acks=[];
 const reply=Object.assign(m=>acks.push(m),{batch:true});
 const rows=A.rooms[k].messages;
 const items=['Раз','Два','Три'].map(text=>({tag:store.nonce(),
  body:{kind:'message',id:store.nonce(),a:'',at:Date.now(),text,author:b,targets:[a]}}));
 const batch={op:'batch',tag:items[0].tag,items};
 await A.receiveChat(b,batch,true);
 const deliver=data=>A.receiveChat(b,data,true,reply);
 for(const patch of [{author:c},{a:'other'},{targets:[d]},{targets:{0:a,length:1}},
                     {file:{size:1}},{kind:'group'},{text:'я'.repeat(6000)}]){
  const bad=structuredClone(batch);Object.assign(bad.items[1].body,patch);await deliver(bad);
 }
 await deliver({...batch,items:[...items,items[0]]});
 assert.equal(rows.length,0);assert.equal(acks.length,0);
 let resume;
 holdWrite=tx=>{holdWrite=null;resume=()=>tx.finish();};
 const sent=deliver(batch),replay=deliver(batch);
 await wait(()=>resume);assert.equal(acks.length,0);
 resume();await Promise.all([sent,replay]);
 assert.deepEqual(rows.map(m=>m.text),['Раз','Два','Три']);
 assert.deepEqual(acks.map(m=>m.tag),items.map(m=>m.tag));
 assert(acks.every(m=>m.op==='ack'));
 await A.destroyMessages();clients.clear();packets.length=0;
 const restored=await make(a);
 await restored.receiveChat(b,batch,true,reply);
 assert.equal(restored.rooms[restored.dm(restored.uid.get(b))].messages.length,3);
 assert.equal(acks.length,6);
 await restored.destroyMessages();dbs.clear();clients.clear();packets.length=0;
 console.log('PASS authenticated bounded batches, reject mixed targets, commit once, deduplicate across restart');
}
async function checkParallelText(){
 for(const parallel of [false,true]){
  dropped=true;
  paths.set(a+b,{parallel});
  const A=await make(a),B=await make(b),ab=A.dm(A.uid.get(b)),ba=B.dm(B.uid.get(a));
  const bytes=Buffer.alloc(128000,83),file=new File([bytes],'sample.bin',{type:'application/octet-stream'});
  assert(await post(A,ab,'Файл',file));
  await wait(()=>packets.some(p=>p.data.op==='part'));
  assert(await post(A,ab,'Срочный текст'));
  await wait(()=>B.rooms[ba].messages.length===2&&!A.chatStore.queued(b));
  const rows=B.rooms[ba].messages;
  assert.deepEqual(rows.map(m=>m.text),parallel?['Срочный текст','Файл']:['Файл','Срочный текст']);
  const stored=await B.chatStore.file(rows.find(m=>m.file));
  assert.deepEqual(Buffer.from(await stored.arrayBuffer()),bytes);
  assert.equal(packets.filter(p=>p.data.body?.text==='Файл').length,1);
  await A.destroyMessages();await B.destroyMessages();dbs.clear();paths.clear();clients.clear();packets.length=0;dropped=false;
 }
 console.log('PASS short text during file, complete bytes, no duplicate headers, legacy serialization');
}
async function checkPromptRetry(){
 // An accepted local write is not an ACK. Move one existing retry forward
 // without accelerating the rest, or reviving alerts on a different route.
 clients.set(b,{receiveChat(){}});
 let probes=0;
 paths.set(a+b,{watch:()=>probes++});
 const start=ClientDate.instant=Date.now(),A=await make(a);
 const k=A.dm(A.uid.get(b));
 assert(await post(A,k,'Первый пакет'));assert(await post(A,k,'За ним'));
 const at=async ms=>{ClientDate.instant=start+ms;A.chatOnline();await sleep(35);};
 const begins=()=>packets.filter(p=>p.data.op==='begin').map(p=>p.data);
 await wait(()=>begins().length===1);
 await at(899);assert.equal(begins().length,1);
 await at(900);assert.equal(probes,1);assert.equal(begins().length,2);
 assert.deepEqual(begins()[1],begins()[0]);
 await at(13499);assert.equal(begins().length,2);
 await at(13500);assert.equal(begins().length,3);
 assert.equal(begins()[2].body.quiet,true);
 paths.set(a+b,{});A.chatStore.resume(b);
 await wait(()=>begins().length===4);
 assert.equal(begins()[3].body.quiet,true);
 await at(15100);assert.equal(begins().length,4,'no early replay on a different transport');
 assert.equal(new Set(begins().map(m=>m.tag)).size,1);
 const ack={op:'ack',tag:begins()[0].tag};
 A.receiveChat(b,ack);await wait(()=>begins().length===5);
 assert.equal(begins()[4].body.text,'За ним');
 A.receiveChat(b,ack);assert.equal(A.chatStore.queued(b),1,'late ACK must not advance a second time');
 A.receiveChat(b,{op:'ack',tag:begins()[4].tag});
 assert.equal(A.chatStore.queued(b),0);assert.equal(A.chatStore.queuedMessages(),0);assert.equal(probes,1);
 await A.destroyMessages();dbs.delete(a);clients.clear();paths.clear();packets.length=0;delete ClientDate.instant;
 console.log('PASS prompt same-link text replay, original retry budget, quiet route change, ordering and stale ACK');
}
async function checkPushStatus(){
 // Keep a direct link reporting success while the other device sleeps.
 // Hold both acknowledgements so the simulated clock can advance past retry.
 clients.set(b,{receiveChat(){},destroyMessages(){}});
 ClientDate.instant=Date.now();
 const offers=new Map(),forgotten=[];
 let A,k;
 async function start(){
  A=await make(a);k=A.dm(A.uid.get(b));
  A.backgroundDelivery.offer=q=>offers.set(q.tag,q);
  A.backgroundDelivery.forget=tag=>{forgotten.push(tag);offers.delete(tag);};
 }
 const message=()=>last(A,k),status=()=>A.messageStatus(message(),0);
 const first=()=>[...offers.values()][0];
 const begins=tag=>packets.filter(p=>p.data.tag===tag&&p.data.op==='begin').length;
 async function sent(){
  await wait(()=>first()&&begins(first().tag)===1);
  return first();
 }
 async function directRetry(q){
  const n=begins(q.tag);
  ClientDate.instant+=5000;A.chatOnline();
  await wait(()=>begins(q.tag)>n);
 }
 await start();
 assert(await post(A,k,'Отложенное подтверждение'));
 let q=await sent();
 A.chatStore.pushSending(q,true);
 assert.equal(A.chatStore.deliveryReason(k,message()),'sending');
 assert.equal(A.chatStore.queueHealth().sending,1);
 await directRetry(q);assert.doesNotMatch(status(),/retry-message/);
 A.chatStore.pushSending(q,false);assert.match(status(),/retry-message/);
 A.chatStore.pushSending(q,true);assert.doesNotMatch(status(),/retry-message/);
 A.chatStore.pushed(q);
 A.chatStore.pushSending(q,false);
 assert.equal(A.chatStore.deliveryReason(k,message()),'accepted');
 assert.equal(A.chatStore.queueHealth().accepted,1);
 assert.match(status(),/msg-state sent/);assert(!message().delivered.length);
 assert(!message().failed&&!message().delayed);
 A.chatStore.retry(k,0); // A click already queued by the old UI.
 assert(!forgotten.length&&A.chatStore.stillPending(q));
 await A.destroyMessages();offers.clear();packets.length=0;
 await start();await wait(()=>begins(q.tag)===1);
 assert.equal(offers.size,0,'Accepted mailbox item must not be offered again on restart');
 await directRetry(q);
 assert.match(status(),/msg-state sent/);assert(!message().delayed);
 assert.equal(A.chatStore.queued(b),1);
 // A real peer rejection remains actionable. A late response for that
 // old tag cannot affect the new attempt for the same message ID.
 A.receiveChat(b,{op:'reject',tag:q.tag});
 assert.match(status(),/retry-message/);assert(message().failed);
 assert.equal(A.chatStore.queued(b),0);assert(forgotten.includes(q.tag));
 assert.equal(A.chatStore.deliveryReason(k,message()),'failed');
 assert.equal(Object.values(A.chatStore.queueHealth()).reduce((a,b)=>a+b,0),0);
 A.chatStore.pushed(q);assert(message().failed);
 A.chatStore.retry(k,0);
 const retry=await sent();assert.notEqual(q.tag,retry.tag);assert.equal(q.body.id,retry.body.id);
 A.chatStore.pushedAck(q);assert(!message().delivered.length);
 A.chatStore.pushedAck(retry);assert.match(status(),/msg-state delivered/);
 assert.equal(A.chatStore.queued(b),0);
 assert(await post(A,k,'Прямое подтверждение'));
 q=await sent();await directRetry(q);assert.match(status(),/retry-message/);
 A.chatStore.pushed(q);assert(!message().delayed);
 assert.match(status(),/msg-state sent/);
 A.receiveChat(b,{op:'ack',tag:q.tag});A.chatStore.pushed(q);
 assert.match(status(),/msg-state delivered/);
 assert(await post(A,k,'Квитанция до подтверждения'));
 q=await sent();A.chatStore.pushed(q);
 for(const level of ['delivered','read']){
  await A.receiveChat(b,{op:'begin',tag:A.chatStore.nonce(),
   body:{kind:'receipt',a:'',author:b,targets:[a],id:q.body.id,level}});
  assert.match(status(),new RegExp('msg-state '+level));
 }
 assert.equal(A.chatStore.queued(b),0);
 A.receiveChat(b,{op:'reject',tag:q.tag});assert.match(status(),/msg-state read/);
 await A.destroyMessages();
 dbs.delete(a);clients.clear();packets.length=0;dropped=false;delete ClientDate.instant;
 console.log('PASS push in flight, exhaustion, pending, direct retry, restart, peer rejection, stale tag, saved ACK and receipts');
}
async function checkGroupRecovery(){
 dropped=true;
 const A=await make(a);
 let B=await make(b),C=await make(c);
 A.groups.push({id:0,name:'Тест передачи',members:[A.uid.get(b),A.uid.get(c)],channels:['hall']});
 A.rooms.hall={name:'Общий',g:0,people:[],voice:[],messages:[],kind:'text'};
 assert(A.syncGroup(0));
 const addr=A.chatAddress('hall');
 await wait(()=>B.chatLookup(addr)&&C.chatLookup(addr)&&
  !A.chatStore.waitingGroup(b,A.groups[0].gid)&&!A.chatStore.waitingGroup(c,A.groups[0].gid));
 const guest=B.chatLookup(addr);
 // The owner and destination can return independently after a restart.
 online.delete(a);refresh(b);B.chatOnline();
 assert(await post(B,guest,'До восстановления'));
 const bytes=Buffer.alloc(42000,117);
 Buffer.from('89504e470d0a1a0a','hex').copy(bytes);
 const image=new File([bytes],'Снимок.png',{type:'image/png'});
 assert(await post(B,guest,'Снимок',image,{photo:true}));
 const imageID=last(B,guest).id;
 assert.equal(B.chatStore.queued(a),2);assert.equal(B.chatStore.queuedMessages(),2);
 await B.destroyMessages();B=await make(b);
 assert.equal(B.chatStore.queued(a),2);assert.equal(B.chatStore.queuedMessages(),2);
 online.delete(c);refresh(a);A.chatOnline();
 paths.set(b+a,{});let broke=false;
 filterPacket=(from,to,p)=>{
  if(from===a&&to===b&&p.op==='ack')return true; // participant receipt still settles this hop
  if(from===b&&to===a&&p.op==='part'&&!broke){
   broke=true;paths.set(b+a,{});queueMicrotask(()=>B.chatStore.resume(a));return true;
  }
 };
 online.add(a);refresh(b);B.chatOnline();
 await wait(()=>broke&&last(A,'hall')?.id===imageID&&B.chatStore.queued(a)===0);
 assert.equal(A.chatStore.queued(c),2);
 assert.equal(Object.values(A.chatStore.queueHealth()).reduce((a,b)=>a+b,0),A.chatStore.queuedMessages());
 assert.deepEqual(A.rooms.hall.messages.map(m=>m.text),['До восстановления','Снимок']);
 assert.equal(packets.filter(p=>p.from===b&&p.data.body?.id===imageID&&p.data.body.kind==='message').length,2);
 assert(!last(A,'hall').offer);
 assert.deepEqual(Buffer.from(await (await A.chatStore.file(last(A,'hall'))).arrayBuffer()),bytes);
 assert.deepEqual(last(B,guest).delivered,[a]);
 filterPacket=null;
 // A paired installation is new and did not see the original membership.
 await C.destroyMessages();dbs.delete(c);C=await make(c);assert(!C.chatLookup(addr));
 const descriptions=()=>packets.filter(p=>p.to===c&&p.data.body?.kind==='group').length;
 const before=descriptions();
 online.add(c);refresh(a);A.chatOnline();
 await wait(()=>C.chatLookup(addr)&&last(C,C.chatLookup(addr))?.id===imageID&&last(B,guest).delivered.length===2);
 assert.equal(descriptions(),before+1);
 const received=C.rooms[C.chatLookup(addr)].messages;
 assert.equal(received.length,2);assert.equal(received[1].user,C.uid.get(b));
 assert.equal(received[1].file.type,'image/png');assert(!received[1].offer);
 assert.deepEqual(Buffer.from(await (await C.chatStore.file(received[1])).arrayBuffer()),bytes);
 assert.equal(last(B,guest).read.length,0);
 const bad={kind:'message',author:a,a:addr,id:A.chatStore.nonce(),targets:[c],at:Date.now(),file:{name:'bad.png',size:4,type:'image/png'}};
 const tag=A.chatStore.nonce();
 await C.receiveChat(a,{op:'begin',tag,body:bad});
 await C.receiveChat(a,{op:'part',tag,offset:0,data:btoa('fake')});
 assert.equal(received.length,2);assert(packets.some(p=>p.data.tag===tag&&p.data.op==='reject'));
 // An old Android recipient can still request a photo as a live offer.
 filterPacket=(from,to,p)=>{
  if(from!==a||to!==c||!p.body?.file||p.body.text!=='Старый клиент')return false;
  queueMicrotask(()=>A.receiveChat(c,{op:'reject',tag:p.tag}));return true;
 };
 assert(await post(A,'hall','Старый клиент',image,{photo:true}));
 await wait(()=>received.at(-1).offer&&last(A,'hall').delivered.length===2);
 assert.equal(received.at(-1).offer.source,last(A,'hall').id);
 assert.equal(received.at(-1).offer.size,bytes.length);
 filterPacket=null;
 const requested={op:'channelFile',kind:'get',tag:C.chatStore.nonce(),id:received.at(-1).id,
  source:received.at(-1).offer.source,author:a,to:c,a:addr,offset:0};
 const chunks=[];
 await A.receiveChat(c,requested,true,p=>{chunks.push(Buffer.from(p.data,'base64'));return true;});
 assert.deepEqual(Buffer.concat(chunks),bytes);
 A.groups[0].members=[A.uid.get(b)];assert(A.syncGroup(0));
 await wait(()=>!C.chatLookup(addr));
 await A.receiveChat(c,requested,true,()=>assert.fail('revoked member must not retrieve old image'));
 assert.deepEqual(Buffer.concat(chunks),bytes);
 const ack=[],origin=packet=>ack.push(packet);origin.path={};
 const testTag=A.chatStore.nonce();
 const direct={kind:'message',author:a,a:'',id:A.chatStore.nonce(),at:Date.now(),text:'Ответ на тот же канал',targets:[c]};
 await C.receiveChat(a,{op:'begin',tag:testTag,body:direct},true,origin);
 assert.equal(ack.length,1);assert.equal(ack[0].op,'ack');assert.equal(ack[0].tag,testTag);
 for(const client of [A,B,C])await client.destroyMessages();
 dbs.clear();paths.clear();clients.clear();packets.length=0;dropped=false;
 console.log('PASS group offline restart, replaced mid-image path, lost ACK, new installation, exact image, invalid image rejection, legacy fallback, same-path ACK');
}
async function main(){
 await checkWriteBarrier();await checkBatch();await checkParallelText();await checkGroupRecovery();
 assert.equal(channelSounds.length,1,'One live channel cue by default, no cue for history or retries');
 channelSounds.length=0;
 await checkRaces();await checkQuickReconnect();await checkColdRetry();await checkPromptRetry();await checkPushStatus();
 const A=await make(a),B=await make(b),C=await make(c),D=await make(d);
 const ab=A.dm(A.uid.get(b)),ba=B.dm(B.uid.get(a));
 assert.notEqual(ab,ba);
 online.delete(b);refresh(a);A.chatOnline();
 assert(await post(A,ab,'Привет <mark>🚲\nВторая строка'));
 assert(!last(A,ab).sent&&!last(B,ba));
 online.add(b);refresh(a);A.chatOnline();
 await wait(()=>last(A,ab).delivered.includes(b));
 assert.equal(B.S.unread[ba],1);assert(!last(A,ab).read.length);
 B.S.room=ba;B.markRead();
 assert(B.chatPanel(false).includes('&lt;mark&gt;'));assert(!B.chatPanel(true).includes('<mark>'));
 let allow;
 mediaInput=new Promise(resolve=>{allow=resolve;});
 const asking=B.beginRecording();
 assert(B.S.writing);B.resetRecording();allow(stream());await asking;
 assert.equal(stops,1);assert.equal(B.rooms[ba].messages.length,1);
 mediaInput=Promise.resolve(stream());await B.beginRecording();B.finishRecording(false);await sleep(1);
 assert.equal(stops,2);assert.equal(B.S.pendingFile[ba].file.size,5);assert.equal(B.rooms[ba].messages.length,1);
 delete B.S.pendingFile[ba];
 await wait(()=>last(A,ab).read.includes(b));
 assert.equal(B.S.unread[ba],0);
 const first=packets.find(p=>p.from===a&&p.data.body?.kind==='message');
 await B.receiveChat(a,first.data);assert.equal(B.rooms[ba].messages.length,1);
 // A missing ACK and duplicate packet must not duplicate the history.
 assert(dropped);
 B.S.replies[ba]=0;
 const bytes=Buffer.alloc(24056);crypto.getRandomValues(bytes);
 assert(await post(B,ba,'Снимок',new File([bytes],'фото.webp',{type:'image/webp'})));
 await wait(()=>last(A,ab)?.file);
 assert.equal(last(A,ab).reply,0);
 assert.deepEqual(Buffer.from(await (await A.chatStore.file(last(A,ab))).arrayBuffer()),bytes);
 A.chatStore.react(ab,1,'❤️');
 await wait(()=>last(B,ba).reactions['❤️']?.count===1);
 A.chatStore.react(ab,1,'❤️');
 await wait(()=>last(B,ba).reactions['❤️']?.count===0);
 const note=new File([new Uint8Array([1,2,3])],'Заметка.webm',{type:'audio/webm'});
 assert(await post(A,ab,'Голосовое сообщение',note,{voice:9,transcript:'Синтетическая заметка'}));
 await wait(()=>last(B,ba)?.voice===9);
 assert.equal(last(B,ba).transcript,'Синтетическая заметка');
 const g=A.addGroupChat('Компания',[A.uid.get(b),A.uid.get(c)]),address=A.chatAddress(g);
 await wait(()=>B.chatLookup(address)&&C.chatLookup(address));
 const gb=B.chatLookup(address),gc=C.chatLookup(address);
 assert(!B.chatStore.canManage(B.rooms[gb]));
 assert(await post(B,gb,'У нас разные индексы'));
 await wait(()=>last(C,gc)?.text==='У нас разные индексы');
 assert.equal(last(C,gc).user,C.uid.get(b));
 C.S.room=gc;C.markRead();A.S.room=g;A.markRead();
 await wait(()=>last(B,gb).read.length===2);
 const forwarded=packets.find(p=>p.data.body?.a===address&&p.data.body.kind==='message'&&p.to===c);
 assert.equal(forwarded.from,a);assert(!D.chatLookup(address));
 const spoof=structuredClone(forwarded.data);spoof.tag='e'.repeat(32);spoof.body.text='Подделка';spoof.body.id='f'.repeat(32);
 await C.receiveChat(d,spoof);await A.receiveChat(d,spoof);
 assert.equal(C.rooms[gc].messages.length,1);assert.equal(A.rooms[g].messages.length,1);
 assert(A.updateMembersForChat(A.rooms[g],[A.uid.get(b),A.uid.get(d)]));
 await wait(()=>D.chatLookup(address)&&!C.chatLookup(address));
 assert.equal(D.rooms[D.chatLookup(address)].messages.length,0);
 assert(!await post(C,gc,'Нет доступа'));problems.pop();
 assert(await post(A,g,'Только новый состав'));
 await wait(()=>last(D,D.chatLookup(address))?.text==='Только новый состав');
 assert.equal(C.rooms[gc].messages.length,1);
 A.groups.push({id:0,name:'Группа каналов',members:[A.uid.get(b)],channels:['test']});
 A.rooms.test={name:'Общий',g:0,people:[],voice:[],messages:[],kind:'text'};
 assert(A.syncGroup(0));const addr=A.chatAddress('test');
 await wait(()=>B.chatLookup(addr));
 assert.equal(A.chatStore.alertMode('test'),'all');assert.equal(B.chatStore.alertMode(B.chatLookup(addr)),'all');
 for(const store of [A.chatStore,B.chatStore])assert(store.setGroupAlertMode(0,'mentions'));
 assert(!B.canManageGroup(0));assert(await post(B,B.chatLookup(addr),'Из канала'));
 await wait(()=>last(A,'test')?.text==='Из канала');
 const savedCategory=await checkCategories(A,B,addr);
 const mention=await checkMentions(A,B,C);
 const alerts=await checkChannelAlerts(A,B,addr);
 const atRestart=await checkGroupAlerts(A,B,addr);
 assert(A.chatStore.snooze('test',60));const deadline=A.chatStore.snoozeUntil('test');
 assert(deadline>Date.now());
 A.S.drafts[ab]='Секретный черновик';A.S.replies[ab]=1;A.S.pins.add(ab);A.S.activeThread=ab;
 await A.chatStore.commit();await A.destroyMessages();
 for(const row of dbs.get(a).values()){
  assert(row.iv.byteLength===12);
  assert(!Buffer.from(row.data).includes(Buffer.from('Секретный черновик')));
 }
 contacts.set(a,[d,c,b]);const restored=await make(a),newKey=restored.dm(restored.uid.get(b));
 assert.notEqual(newKey,ab);
 assert.equal(restored.S.drafts[newKey],'Секретный черновик');
 assert.equal(restored.S.activeThread,newKey);assert.equal(restored.S.replies[newKey],1);assert(restored.S.pins.has(newKey));
 assert.equal(restored.rooms[newKey].messages[1].user,restored.uid.get(b));
 const blob=await restored.chatStore.file(restored.rooms[newKey].messages[1]);
 assert.deepEqual(Buffer.from(await blob.arrayBuffer()),bytes);
 assert(restored.chatLookup(address)&&restored.chatLookup(addr));
 assert.deepEqual(restored.groups[0].collapsed,[savedCategory]);
 assert.equal(restored.rooms.stage.category,savedCategory);
 assert.equal(restored.chatStore.groupAlertMode(0),'mentions');
 assert.equal(restored.chatStore.alertMode('test'),'all');
 assert.equal(restored.chatStore.alertMode('stage'),'silent');
 assert.equal(restored.groups[0].name,'Снова вместе');assert(restored.rooms.extra.pinnedChannel);
 assert.equal(restored.chatStore.groupMuteUntil(0),-1);assert(restored.chatStore.alertsMuted('future'));
 assert.equal(restored.chatStore.snoozeUntil('extra'),-1);assert(restored.mentionBadge('extra').includes('Упоминания · 2'));
 assert(restored.chatStore.muteGroup(0,0));assert(!restored.chatStore.alertsMuted('future'));
 assert.equal(restored.chatStore.snoozeUntil('test'),deadline);assert(restored.chatStore.snooze('test',0));
 assert(restored.chatStore.alertsMuted('extra'));assert(restored.chatStore.alertsMuted('stage'));
 assert(restored.chatStore.snooze('extra',0));assert(!restored.chatStore.alertsMuted('extra'));
 assert.equal(restored.S.unread.test,alerts.unread);assert(restored.mentionBadge('test').includes('Упоминания · 3'));
 for(const packet of [alerts.plain,alerts.tagged]){
  await restored.receiveChat(b,packet);
  await restored.receiveChat(b,{...packet,tag:restored.chatStore.nonce()});
 }
 assert.deepEqual(alertCounts(),atRestart);
 assert.equal(restored.groups[0].categories[0].name,'Остальные');
 assert(!restored.channelSections(restored.groups[0],true).includes('Зал'));
 assert(restored.mentionBadge(mention.group));
 assert.equal(restored.mentions.draft(mention.group)[0].id,c);
 await restored.receiveChat(b,mention.packet);
 await restored.receiveChat(b,{...mention.packet,tag:restored.chatStore.nonce()});
 assert.deepEqual(alertCounts(),atRestart);
 restored.S.room=mention.group;restored.markRead();assert(!restored.mentionBadge(mention.group));
 // Removing a recipient retires only their copy of the channel.
 const retiredKey=B.chatLookup(addr);
 assert(restored.updateMembersForChat(restored.rooms.test,[]));await wait(()=>B.rooms[retiredKey].retired);
 assert.equal(B.chatStore.setAlertMode(retiredKey,'all'),false);
 assert.equal(B.chatStore.muteGroup(B.rooms[retiredKey].g,-1),false);
 assert.equal(B.chatStore.pinChannel(retiredKey,true),false);
 assert.equal(B.chatStore.snooze(retiredKey,-1),false);
 // A mailbox acknowledgement applies to the entire decrypted envelope.
 // An invalid row cannot leave the rest in RAM for a later accidental ACK.
 {
  const store=restored.chatStore,thread=restored.rooms[newKey].messages;
  const before=thread.length,fromPhone={id:store.nonce(),peer:b,mine:false,text:'Из истории телефона',
   at:Date.now(),unread:true,sent:false,delivered:false,read:false};
  const reply={...fromPhone,id:store.nonce(),mine:true,text:'Ответ из истории',unread:false,
   reply:fromPhone.id,sent:true,delivered:true,read:true};
  for(const bad of [{...reply,a:'channel'},{...reply,file:'not allowed'},{...reply,id:fromPhone.id},
    {...reply,text:''},{...reply,peer:a},{...reply,at:-1}]){
   assert.equal(await store.accountHistory.restore([fromPhone,bad]),false);
   assert.equal(thread.length,before);
  }
  assert(await store.accountHistory.restore([fromPhone,reply]));
  assert.equal(thread.length,before+2);
  assert.equal(thread.at(-1).reply,before);
  assert.equal(thread.at(-2).user,restored.uid.get(b));
  assert.deepEqual(thread.at(-1).read,[b]);
  assert.equal(await store.accountHistory.restore([{...fromPhone,text:'Конфликт'}]),false);
  assert(await store.accountHistory.restore([{...fromPhone,unread:false}]));
  assert(await store.accountHistory.restore([fromPhone,{...reply,read:false}]));
  assert.equal(thread.length,before+2);
  assert.equal(thread.at(-2).unread,false);
  assert.deepEqual(thread.at(-1).read,[b]);
  assert(!packets.some(p=>[reply.id,fromPhone.id].includes(p.data.body?.id)));
  console.log('PASS atomic account history validation, reply indices, monotonic reads, no new outgoing messages');
  const id=store.nonce(),file={type:'application/octet-stream',name:'file.bin',size:3};
  const media={id:store.nonce(),reader:'1'.repeat(64),key:'2'.repeat(64),digest:'3'.repeat(64),
   msg:id,file,size:3,until:Date.now()+60000};
  const item={...fromPhone,id,media,text:'',at:fromPhone.at+5};
  const quote={...reply,id:store.nonce(),reply:id,at:item.at+1};
  assert(await store.accountHistory.restore([quote]));
  restored.S.replies[newKey]=thread.length-1;
  assert(await store.accountHistory.restore([item],new Uint8Array([1,2,3])));
  assert.equal(thread.at(-2).id,id);
  assert.equal(thread.at(-1).reply,thread.length-2);
  assert.equal(restored.S.replies[newKey],thread.length-1);
  const remote={...thread.at(-2),user:1,unread:false,fileId:store.nonce()};
  async function delta(m){
   const data={version:1,recent:['dm1'],active:'',pending:[],seen:[],groups:[],
    people:[a,b].map(id=>({id,face:0,name:'test'})),
    histories:[{k:'dm1',name:'test',kind:'direct',dm:1,people:[1],messages:[m]}]};
   const head=Buffer.from(JSON.stringify({data,ids:[]}));
   const size=Buffer.alloc(4);size.writeUInt32BE(head.length);
   await store.accountHistory.merge(new Blob([size,head]),()=>true,async()=>{});
  }
  await assert.rejects(delta({...remote,id:store.nonce()}),/Incomplete attachment/);
  await assert.rejects(delta({...remote,file:{...file,size:4}}),/Incomplete attachment/);
  await delta(remote);
  assert.equal(thread.at(-2).unread,false);
  assert.notEqual(thread.at(-2).fileId,remote.fileId);
  console.log('PASS text preceding attachment, draft and quote positions, authenticated status delta with another local file ID');
 }
 await restored.chatStore.commit();await restored.destroyMessages();
 assert.deepEqual(problems,[]);
 const old=dbs.get(a).get(a+'/catalog');
 const wrong=await make(a,secrets.get(b));
 assert.equal(problems.length,1);assert(!wrong.recent.length);assert(old===dbs.get(a).get(a+'/catalog'));
 console.log('Lumo messaging OK: 4 isolated clients, queued delivery, read, deduplication, files, synthetic voice, groups, channel categories, role checks, local collapse, ID mentions, channel alerts, group mute, timed pauses, local pins, revocation and encrypted restart.');
}
module.exports={make,clients,ids,contacts,online,refresh,wait,last,post,packets,problems,sleep,dbs};
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{for(const x of clients.values())x.destroyMessages();});
