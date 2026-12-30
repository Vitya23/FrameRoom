// Four local profiles. The contact graph contains no B-C or C-D links.
// All group frames use the production store and separate transport entry.
'use strict';
const assert=require('node:assert/strict'),{webcrypto:{subtle}}=require('node:crypto');
const {make,clients,ids,online,contacts,wait,post,last,packets,problems,sleep}=require('./LumoMessages.cjs');
const [a,b,c,d]=ids,paths=new Map(),keys=new Map(),frames=[];
const utf8=new TextEncoder(),alg={name:'ECDSA',hash:'SHA-256'};
const acl=x=>x.chatStore.roles;
const up=(x,y)=>online.has(x)&&online.has(y)&&clients.has(x)&&clients.has(y);
const path=(x,y)=>{
 if(!up(x,y))return;
 const key=[x,y].sort().join();
 if(!paths.has(key))paths.set(key,{});
 return paths.get(key);
};
const send=(x,y,data)=>{
 if(!up(x,y))return false;
 assert(acl(clients.get(x)).peer(y));
 const packet=JSON.parse(JSON.stringify(data));
 frames.push([x,y,packet]);
 const reply=p=>send(y,x,p);
 reply.path=path(x,y);
 queueMicrotask(()=>acl(clients.get(y)).receive(x,packet,reply));
 return true;
};
const sign=async(id,text)=>({signature:Buffer.from(await subtle.sign(alg,keys.get(id).privateKey,utf8.encode(text))).toString('base64')});
const open=id=>make(id,undefined,undefined,{
 groupSign:text=>sign(id,text),
 groupVerify:(uid,text,p)=>subtle.verify(alg,keys.get(uid).publicKey,Buffer.from(p.signature,'base64'),utf8.encode(text)),
 groupPath:peer=>path(id,peer),groupOnline:peer=>up(id,peer),groupDial:()=>false,groupSend:(peer,data)=>send(id,peer,data)
});
async function disconnect(id){
 online.delete(id);
 for(const [key,p] of paths)if(key.includes(id)){
  paths.delete(key);for(const x of clients.values())x.chatStore.lost(p);
 }
 await clients.get(id).destroyMessages();clients.delete(id);
 for(const x of clients.values())x.chatOnline();
}
async function restart(id){
 online.add(id);const x=await open(id);
 for(const [peer,y] of clients)if(peer!==id){acl(x).ready(peer);acl(y).ready(id);}
 return x;
}
const cert=x=>x.groups[0]?.certificate;
async function test(){
 for(const id of ids)keys.set(id,await subtle.generateKey({name:alg.name,namedCurve:'P-256'},false,['sign','verify']));
 contacts.set(d,[b]);contacts.set(a,[b,c]);
 let A=await open(a),B=await open(b),C=await open(c),D=await open(d);
 const key='chan'+'1'.repeat(32);
 A.groups.push({id:0,name:'Разговоры',members:[A.uid.get(b),A.uid.get(c)],channels:[key]});
 A.rooms[key]={g:0,kind:'text',name:'Общий',messages:[],people:[],voice:[]};
 assert(A.syncGroup(0));const addr=A.chatAddress(key);
 const group=x=>x.groups[0],room=x=>x.chatLookup(addr),messages=x=>x.rooms[room(x)].messages;
 await wait(()=>cert(B)&&cert(C));
 assert(!room(D));
 assert(acl(A).save(group(A),{name:'Помощник',color:'#35be97',permissions:['write','voice','channels','inviteGroup','remove']}));
 const role=acl(A).list(group(A))[1];
 assert(acl(A).assign(group(A),A.uid.get(b),role.id));
 assert(!acl(A).save(group(A),{name:'Владелец',color:'#112233',permissions:[]}));
 assert(!acl(B).assign(group(B),B.uid.get(c),role.id));
 await wait(()=>cert(C)?.root.body.version===3&&cert(B)?.root.body.version===3);
 assert(acl(B).authorized(addr,b,'channels'));
 assert(!acl(C).authorized(addr,c,'remove'));
 assert(!acl(B).exclude(group(B),B.uid.get(a)));
 const old=structuredClone(cert(B));old.root.body.policy.roles[0].permissions.push('channels');
 await acl(C).receive(b,{op:'state',cert:old},()=>true);
 assert(!acl(C).authorized(addr,c,'channels'));
 assert(!acl(C).authorized(addr,d,'voice'));
 console.log('PASS owner-issued roles, wrong group, forged policy, immutable owner');
 await disconnect(a);
 assert(await post(B,room(B),'Без владельца'));
 await wait(()=>last(C,room(C))?.text==='Без владельца'&&messages(B)[0].delivered.includes(c));
 assert.deepEqual(messages(B)[0].read,[]);
 assert(!messages(B)[0].delivered.includes(a));
 assert(!packets.some(p=>p.from===b&&p.to===c));
 assert(acl(B).invite(group(B),[B.uid.get(d)]));
 await wait(()=>room(D)&&acl(C).member(addr,d));
 assert(!messages(D).length);
 assert(!acl(D).authorized(addr,d,'channels'));
 assert(acl(B).authorized(addr,d,'member'));
 assert(!acl(D).exclude(group(D),D.uid.get(c)));
 const add='chan'+'2'.repeat(32);
 B.rooms[add]={g:0,kind:'voice',name:'Эфир',messages:[],people:[],voice:[],friendsOpen:true};
 group(B).channels.push(add);
 assert.equal(B.syncGroup(0),false,'A delegate cannot open voice to guests');
 B.rooms[add].friendsOpen=false;assert(B.syncGroup(0));
 await wait(()=>group(C).channels.length===2&&group(D).channels.length===2);
 assert(acl(C).authorized(B.chatAddress(add),d,'voice'));
 assert(!C.rooms[C.chatLookup(B.chatAddress(add))].friendsOpen);
 console.log('PASS owner offline, two non-friends exchange text, scoped invitation, delegated voice channel, no old history for new member');
 await disconnect(d);
 assert(await post(B,room(B),'Подписанная история'));
 await wait(()=>messages(C).length===2);
 await disconnect(b);
 D=await restart(d);
 await wait(()=>messages(D).some(m=>m.text==='Подписанная история'));
 assert.deepEqual(messages(D).map(m=>m.text),['Подписанная история']);
 const item=frames.find(([x,y,p])=>x===c&&y===d&&p.op==='history');
 assert(item);const altered=structuredClone(item[2]);
 altered.row.text='Подмена';altered.row.id='8'.repeat(32);
 await acl(D).receive(c,altered,()=>true);
 assert.equal(messages(D).length,1);
 const dmCount=Object.keys(D.rooms).length;
 await acl(D).receive(c,{op:'begin',tag:'9'.repeat(32),body:{...altered.row,kind:'message',a:'',author:c}},()=>true);
 assert.equal(Object.keys(D.rooms).length,dmCount);
 B=await restart(b);
 await wait(()=>messages(B)[1].delivered.includes(d));
 assert.equal(messages(D).length,1);
 assert.equal(messages(B)[1].read.length,0);
 assert(acl(B).authorized(addr,b,'remove'));
 await sleep(100);
 assert((await B.chatStore.backup()).length);
 console.log('PASS encrypted restart and archive, signed offline backfill, forged history and DM rejected, deduplication, no invented read');
 assert(acl(B).exclude(group(B),B.uid.get(d)));
 await wait(()=>group(D).retired&&!acl(C).member(addr,d));
 assert(!acl(C).authorized(addr,d,'voice'));
 assert(!acl(B).invite(group(B),[B.uid.get(d)]));
 A=await restart(a);
 await wait(()=>group(A).channels.length===2);
 assert(acl(A).remove(group(A),role.id));
 await wait(()=>cert(B)?.root.body.version===4&&cert(C)?.root.body.version===4);
 assert(!acl(B).authorized(addr,b,'remove'));
 assert(!acl(B).authorized(addr,b,'channels'));
 assert(!acl(C).member(addr,d));
 assert(acl(A).save(group(A),{id:'member',name:'Читатель',color:'#818cf8',permissions:[]}));
 await wait(()=>cert(C)?.root.body.version===5&&cert(B)?.root.body.version===5);
 assert(!acl(B).authorized(addr,b,'voice'));
 assert(!await post(B,room(B),'Запрещено'));
 assert(await post(A,key,'Разрешено владельцу'));
 await wait(()=>last(B,room(B))?.text==='Разрешено владельцу');
 assert(!acl(B).invite(group(B),[B.uid.get(d)]));
 const previous=frames.find(([x,y,p])=>x===b&&y===c&&p.op==='state'&&p.cert.changes.length===1);
 assert(previous);await acl(C).receive(b,previous[2],()=>true);
 assert(!acl(C).member(addr,d)&&!acl(C).authorized(addr,b,'write'));
 console.log('PASS removal, old grant rejected, revoked voice and send, owner return, read-only role');
 const direct=A.addGroupChat('Общая беседа',[A.uid.get(b),A.uid.get(c)]),thread=A.chatAddress(direct);
 const chat=x=>x.rooms[x.chatLookup(thread)];
 await wait(()=>chat(B)?.certificate&&chat(C)?.certificate);
 assert(acl(B).authorized(thread,b,'write')&&!acl(B).authorized(addr,b,'write'));
 assert(acl(B).invite(chat(B),[B.uid.get(d)]));
 await wait(()=>chat(D)&&acl(A).member(thread,d)&&acl(C).member(thread,d));
 assert(!contacts.get(a).includes(d)&&!contacts.get(c).includes(d));
 assert(acl(A).exclude(chat(A),A.uid.get(d)));
 await wait(()=>chat(D)===undefined&&!acl(C).member(thread,d));
 assert(!acl(D).member(thread,c));
 await disconnect(a);
 const payload=new File([new Uint8Array(24003).fill(7)],'Пример.txt',{type:'text/plain'});
 assert(await post(C,C.chatLookup(thread),'Проверка файла',payload));
 await wait(()=>chat(B).messages.length===1&&chat(C).messages[0].delivered.includes(b));
 const received=await B.chatStore.file(chat(B).messages[0]);
 assert.deepEqual(await received.arrayBuffer(),await payload.arrayBuffer());
 assert(!frames.some(([x,y,f])=>x===c&&y===d&&f.op==='begin'&&f.body?.a===thread));
 assert((await B.chatStore.backup()).length);
 console.log('PASS separate group-chat permissions, owner excludes a non-friend, direct file delivery while owner is offline');
}
test().catch(e=>{console.error(e,problems.slice(-4),frames.slice(-6).map(([x,y,p])=>[x[0],y[0],p.op]));process.exitCode=1;})
 .finally(async()=>{for(const x of clients.values())await x.destroyMessages();});
