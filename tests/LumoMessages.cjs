// No app, real profile, network or devices. Run with node tests/LumoMessages.cjs
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const crypto=require('node:crypto').webcrypto;
const read=file=>fs.readFileSync(path.join(__dirname,'../app/lumo',file+'.js'),'utf8');
const source=['data','app','conversations','messages','mentions','messenger'].map(read).join('\n');
const create=new Function('api','indexedDB','crypto','document','window','innerWidth','root','navigator','MediaRecorder',[
 "const signal=new AbortController().signal,render=()=>{},toast=api.toast,ICONS={},ASSETS={};",
 'const applyStyles=()=>{},personAvatar=()=>"",soundMention=api.mention;',
 'function promote(k){const i=recent.indexOf(k);if(i>=0)recent.splice(i,1);recent.unshift(k);}',
].join('\n')+'\n'+source+'\n'+
 'return {updateContacts,S,rooms,groups,uid:byUid,dm,addGroupChat,markRead,initMessages,chatOnline,destroyMessages,receiveChat,chatStore,chatAddress,chatLookup,syncGroup,updateMembersForChat,canManageGroup,recent,chatPanel,beginRecording,resetRecording,finishRecording,mentions,mentionBadge,people,saveDraft,extraAction};');
const dbs=new Map(),clients=new Map(),ids=['a','b','c','d'].map(x=>x.repeat(32));
const [a,b,c,d]=ids;
const secrets=new Map(ids.map(id=>[id,crypto.getRandomValues(new Uint8Array(32))]));
const contacts=new Map([[a,[b,c,d]],[b,[d,a]],[c,[a]],[d,[b,a]]]);
const online=new Set(ids),problems=[],packets=[],pings=[];
function database(id){
 const records=dbs.get(id)||new Map();dbs.set(id,records);
 const db={
  close(){},
  transaction(store,mode){
   const tx={
    objectStore:()=>({
     get(k){const r={result:structuredClone(records.get(k))};queueMicrotask(()=>r.onsuccess());return r;},
     put(v,k){records.set(k,structuredClone(v));}
    })
   };
   if(mode==='readwrite')queueMicrotask(()=>tx.oncomplete());return tx;
  }
 };
 return {open(){const r={result:db};queueMicrotask(()=>r.onsuccess());return r;}};
}
let mediaInput,stops=0;
const devices={mediaDevices:{getUserMedia:()=>mediaInput}};
const stream=()=>{const track={stop(){stops++;}};return {getTracks:()=>[track],getAudioTracks:()=>[track]};};
class Recorder {
 static isTypeSupported(){return true;}
 start(){this.state='recording';}
 stop(){this.state='inactive';this.ondataavailable({data:new Blob(['voice'])});queueMicrotask(()=>this.onstop());}
}
const doc={MediaRecorder:Recorder,addEventListener(){},hidden:false,hasFocus:()=>true,querySelector:s=>{
 if(s==='#dialog')return {open:false};
 if(s==='#compose')return doc.activeElement;
 if(s==='#mentionList')return doc.menu;
 if(s!=='.history'&&!s.startsWith('#m-'))return null;
 return {dataset:{},getClientRects:()=>[1],addEventListener(){},getBoundingClientRect:()=>({top:0,bottom:80})};
}};
function refresh(id){
 clients.get(id).updateContacts({me:{id,name:id[0]},online:true,
  people:contacts.get(id).map(p=>({id:p,state:'friend',name:p[0],online:online.has(p)}))});
}
let dropped=false;
async function make(id,secret=secrets.get(id)){
 const x=create({secret:async()=>secret,toast:m=>problems.push(m),mention:key=>pings.push([id,key]),send:(peer,data)=>{
  assert(contacts.get(id).includes(peer),'unapproved transport');
  const copy=JSON.parse(JSON.stringify(data));
  assert(JSON.stringify(copy).length<16384);
  if(!online.has(peer)||!clients.has(peer))return false;
  packets.push({from:id,to:peer,data:copy});
  if(!dropped&&copy.op==='ack'){dropped=true;return true;}
  queueMicrotask(()=>clients.get(peer).receiveChat(id,copy));return true;
 }},database(id),crypto,doc,doc,1400,doc,devices,Recorder);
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
  el.selectionStart=start;el.selectionEnd=end;el.beforeinput({inputType});
  el.setRangeText(value,start,end);x.saveDraft(el);
 }
 function key(key){
  let prevented=false;
  const result=x.mentions.key({key,preventDefault(){prevented=true;},stopPropagation(){}},el);
  assert.equal(result,prevented);return result;
 }
 return {menu,el,type,key,done(){delete doc.activeElement;delete doc.menu;return el.value;}};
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
 assert.equal(C.mentionBadge(gc).includes('@1'),true);assert(!A.mentionBadge(group)&&!B.mentionBadge(gb));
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
 assert.equal(pings.length,1);assert(C.mentionBadge(gc).includes('@2'));
 const notify=editor(B,gb);notify.type('@a');notify.key('Enter');
 assert(await post(B,gb,notify.done()));await wait(()=>pings.length===2);
 assert.equal(pings[1][0],a);assert(A.mentionBadge(group));
 const draft=editor(A,group);draft.type('Черновик @c');draft.key('Tab');draft.done();
 return {group,packet:packets.find(p=>p.to===a&&p.data.body?.id===last(A,group).id).data};
}
async function main(){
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
 assert(!B.canManageGroup(0));assert(await post(B,B.chatLookup(addr),'Из канала'));
 await wait(()=>last(A,'test')?.text==='Из канала');
 const mention=await checkMentions(A,B,C);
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
 assert(restored.mentionBadge(mention.group));
 assert.equal(restored.mentions.draft(mention.group)[0].id,c);
 await restored.receiveChat(b,mention.packet);
 await restored.receiveChat(b,{...mention.packet,tag:restored.chatStore.nonce()});
 assert.equal(pings.length,2);
 restored.S.room=mention.group;restored.markRead();assert(!restored.mentionBadge(mention.group));
 await restored.chatStore.commit();await restored.destroyMessages();
 assert.deepEqual(problems,[]);
 const old=dbs.get(a).get(a+'/catalog');
 const wrong=await make(a,secrets.get(b));
 assert.equal(problems.length,1);assert(!wrong.recent.length);assert(old===dbs.get(a).get(a+'/catalog'));
 console.log('Lumo messaging OK: 4 isolated clients, queued delivery, read, deduplication, files, synthetic voice, groups, channels, ID mentions, one-shot alerts, revocation and encrypted restart.');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{for(const x of clients.values())x.destroyMessages();});
