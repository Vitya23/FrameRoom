const SELF=0, people=[], friends=[], groups=[], rooms=Object.create(null);
const byUid=new Map();
const colors=['#ffba82','#c2a5ff','#81cafc','#bafa70','#8be5d2','#ff97bb','#ffae70','#84caff'];
const online=id=>!!people[id]?.online;
const reachable=id=>!!people[id]?.reachable;
const codeOf=uid=>uid?.toUpperCase().match(/.{1,8}/g)?.join('-')||'';
function personIndex(profile){
 const uid=profile.uid||profile.id;
 const existing=byUid.get(uid);
 if(existing!==undefined)return existing;
 const id=people.length;
 const name=profile.name||'Участник';
 people.push({id,uid,name,display:name,face:profile.face??3,tag:uid?.slice(-8)||'',
   color:colors[id%colors.length],status:'Не в сети',bio:'Не в сети',online:false,reachable:false,presence:'offline'});
 byUid.set(uid,id);return id;
}
function updateContacts(snapshot){
 const me=snapshot.me||{id:'',name:'Гость',face:3};
 const issue=snapshot.discovery==='retry'?'Нет связи с сервером':snapshot.discovery==='connecting'?'Проверяем связь…':'';
 const mine=personIndex(me),mode=me.presence||'online',label=presenceLabels[mode]||'В сети';
 Object.assign(people[mine],{name:me.name,display:me.name,face:me.face,presence:mode,
  online:!!snapshot.online&&mode!=='invisible',reachable:!!snapshot.online,
  status:snapshot.online?label:issue||'Не в сети',bio:snapshot.online?label:me.id?issue||'Подключение…':'Создать профиль'});
 friends.length=0;S.invitations.length=0;
 for(const person of people.slice(1))Object.assign(person,{online:false,reachable:false,presence:'offline',friend:false,status:'Не в сети',bio:'Не в сети'});
 for(const f of snapshot.people){
  const id=personIndex(f),p=people[id],friend=f.state==='friend';
  const presence=f.online&&friend?f.presence||'online':'offline';
  const status=friend&&!f.online&&!f.reachable&&issue?issue:presence==='online'&&f.offer?'В эфире':presenceLabels[presence]||'Не в сети';
  Object.assign(p,{name:f.name,display:f.name,face:f.face,status,presence,online:f.online&&friend,
   reachable:(f.reachable??f.online)&&friend,bio:status,friend,state:f.state});
  if(friend)friends.push(id);else S.invitations.push(id);
 }
 for(const r of Object.values(rooms))if(r.kind==='direct'&&people[r.dm])r.name=people[r.dm].display;
}
const range=(min,max,n)=>Math.max(min,Math.min(max,n));
const first=Date.now();
const state={
 view:'chats',room:'',side:false,drawer:false,expanded:new Set([0]),
 vol:72,lastVol:72,quality:0,paused:false,focus:false,pip:false,share:null,dialog:null,
 selected:new Set(),filter:'all',search:'',invitations:[],call:null,chat:innerWidth>=950,mic:false,ears:true,initialMute:false,noise:true,sensitivity:77,muted:new Set(),unread:{},drafts:{},replies:{},activeThread:'',reduce:false,defaultQuality:1,hideSound:false
};

Object.assign(state,{folder:'all',dark:false,paper:true,info:false,callChat:false,cam:false,spot:null,pendingFile:{},pins:new Set(),missed:false,writing:null});
