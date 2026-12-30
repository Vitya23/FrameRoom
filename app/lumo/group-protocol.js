// Group membership is separate from the address book. A contact is allowed
// to offer an invitation, never to create a private chat for another member.
function createGroupProtocol30(ctx){
 const {uid,self,index,valid,friend,clean,nonce,profile,entity,own,address,lookup,roomList,
  manifest,describe,sync,commit,renderSoon,wake,resume,usable,receive,applyHistory,validCategories}=ctx;
 const perms=['write','voice','inviteVoice','inviteGroup','channels','remove'];
 const basic=()=>({id:'member',name:'Участник',color:'#81b6fa',permissions:perms.slice(0,4)});
 const system={id:'owner',name:'Владелец',color:'#ffc975',permissions:perms};
 const ids=g=>(g?.channels?g.members:g?.people)||[];
 const active=g=>!!g?.gid&&!g.retired&&entity(g.gid)===g;
 const group=g=>g?.g!=null?groups[g.g]:g;
 const contains=(g,id)=>!!g&&!g.retired&&valid(id)&&(id===self()||ids(g).some(i=>uid(i)===id));
 const all=()=>[...groups,...Object.values(rooms).filter(r=>r.kind==='group'&&!r.guest)].filter(active);
 const list=g=>group(g)?.policy?.roles||[basic()];
 const role=(r,i=SELF)=>{
  const g=group(r),id=uid(i);
  if(!contains(g,id))return null;
  if(id===g.owner||i===SELF&&!g.owner)return system;
  return list(g).find(x=>x.id===(g.policy?.assigned[id]||'member'))||null;
 };
 const can=(g,p,i=SELF)=>role(g,i)?.permissions.includes(p)===true;
 const isOwner=g=>role(g)?.id==='owner';
 const byAddress=a=>{const r=rooms[lookup(a)];return r&&own(r);};
 const member=(a,id)=>usable()&&contains(byAddress(a),id);
 function authorized(a,id,p='voice'){
  const g=byAddress(a);
  if(!usable()||!contains(g,id))return false;
  const r=role(g,index(id));
  return p==='member'||p==='owner'?r?.id===p:r?.permissions.includes(p)===true;
 }
 let withdrawing='';
 const peer=id=>usable()&&valid(id)&&id!==self()&&(friend(id)||id===withdrawing||all().some(g=>contains(g,id)));
 // Allow just this final synchronous send on an already authenticated
 // connection. This never dials the former member or changes any ACL.
 function withdraw(id,g,row){
  if(!usable()||!active(g)||contains(g,id))return;
  withdrawing=id;
  try{
   if(api.groupOnline?.(id))api.groupSend(id,{op:'withdraw',gid:g.gid,version:g.version,row});
  }finally{withdrawing='';}
 }
 async function retire(from,p){
  const g=entity(p.gid);
  if(!active(g)||!contains(g,from)||!Number.isSafeInteger(p.version))return;
  if(from===g.owner&&g.version<p.version){
   if(!manifest(from,{kind:'retire',gid:g.gid,version:p.version}))return;
   await commit();renderSoon();return;
  }
  const c=freshCert(g),d=p.row?.body;
  if(!c||p.version!==g.version||d?.type!=='remove'||d.target!==self())return;
  return install(from,{root:c.root,changes:[p.row]});
 }
 const size=x=>new TextEncoder().encode(JSON.stringify(x)).length;
 const copy=x=>JSON.parse(JSON.stringify(x));
 const plain=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
 const keys=(x,set)=>plain(x)&&Object.keys(x).every(k=>set.includes(k));
 const label=s=>!!s&&typeof s==='string'&&s===clean(s,28)&&!/[\r\n\t\u200b-\u200f]/.test(s);
 function validPolicy(p,users){
  if(p===undefined)return true;
  if(!keys(p,['roles','assigned'])||!Array.isArray(p.roles)||p.roles[0]?.id!=='member'||p.roles.length>12||!plain(p.assigned))return false;
  const names=new Set(['владелец']),unique=new Set();
  for(const r of p.roles){
   if(!keys(r,['id','name','color','permissions'])||r.id!=='member'&&!valid(r.id)||unique.has(r.id)||
    !label(r.name)||names.has(r.name.toLowerCase())||typeof r.color!=='string'||!/^#[a-f0-9]{6}$/i.test(r.color)||
    !Array.isArray(r.permissions)||r.permissions.some(x=>!perms.includes(x))||new Set(r.permissions).size!==r.permissions.length)return false;
   unique.add(r.id);names.add(r.name.toLowerCase());
  }
  return Object.entries(p.assigned).every(([id,r])=>valid(id)&&users.includes(id)&&valid(r)&&unique.has(r));
 }
 function policy(g){
  const assigned=Object.fromEntries(ids(g).map(uid).filter(id=>g.policy?.assigned[id]).map(id=>[id,g.policy.assigned[id]]));
  return copy({roles:list(g),assigned});
 }
 function edit(g,change){
  if(!usable()||!active(g)||!isOwner(g))return false;
  const next=policy(g),old=g.policy;
  if(!change(next)||!validPolicy(next,ids(g).map(uid)))return false;
  g.policy=next;
  if(sync(g))return true;
  g.policy=old;return false;
 }
 const save=(g,opt)=>edit(g,p=>{
  const row={id:opt.id||nonce(),name:clean(opt.name,28),color:opt.color,permissions:opt.permissions};
  const i=p.roles.findIndex(x=>x.id===row.id);
  if(opt.id&&i<0)return false;
  if(i<0)p.roles.push(row);else p.roles[i]=row;
  return true;
 });
 const assign=(g,i,id)=>edit(g,p=>{
  if(!ids(g).includes(i)||!p.roles.some(r=>r.id===id))return false;
  if(id==='member')delete p.assigned[uid(i)];else p.assigned[uid(i)]=id;
  return true;
 });
 const remove=(g,id)=>edit(g,p=>{
  if(!valid(id)||!p.roles.some(r=>r.id===id))return false;
  p.roles=p.roles.filter(r=>r.id!==id);
  for(const k in p.assigned)if(p.assigned[k]===id)delete p.assigned[k];
  return true;
 });
 function changeRoster(g,next){
  const key=g.channels?'members':'people',old=g[key];
  g[key]=next;
  if(sync(g))return true;
  g[key]=old;return false;
 }
 function invite(g,people){
  if(!usable()||!active(g)||!can(g,'inviteGroup')||!Array.isArray(people)||!people.length||
    new Set(people).size!==people.length||people.length+ids(g).length>=32||
    people.some(i=>i===SELF||ids(g).includes(i)||!friend(uid(i))))return false;
  if(isOwner(g))return changeRoster(g,[...ids(g),...people]);
  return delegate(g,{type:'invite',add:people.map(profile)});
 }
 function exclude(g,i){
  if(!usable()||!active(g)||!can(g,'remove')||i===SELF||!ids(g).includes(i))return false;
  if(isOwner(g))return changeRoster(g,ids(g).filter(n=>n!==i));
  return role(g,i)?.id==='member'&&delegate(g,{type:'remove',target:uid(i)});
 }
 const wire=(kind,body)=>'FrameRoom/group/v1/'+kind+'\n'+JSON.stringify(body);
 const seal=async(kind,body)=>({body,proof:await api.groupSign(wire(kind,body))});
 const verify=(kind,id,row)=>valid(id)&&plain(row?.proof)&&api.groupVerify(id,wire(kind,row.body),row.proof);
 const stamp=c=>c?c.root.body.version+':'+c.root.body.epoch+':'+c.changes.map(x=>x.body.id).join(','):'';
 const freshCert=g=>g?.certificate?.root?.body?.version===g?.version&&g?.certificate?.root?.body?.gid===g?.gid?g?.certificate:null;
 const MAX_STATE=57000;
 const fits=cert=>cert.changes.length<=48&&size(cert)<=MAX_STATE;
 function validCatalog(g,users){
  const c=g.certificate;
  if(!validPolicy(g.policy,users))return false;
  if(c===undefined)return true;
  if(!validRoot(c?.root?.body)||c.root.body.gid!==g.gid||c.root.body.version!==g.version||!plain(c.root.proof)||
    !Array.isArray(c.changes)||!fits(c)||!c.changes.every(row=>validChange(row,c.root.body)))return false;
  const {body}=replay(c);
  return JSON.stringify(body.policy)===JSON.stringify(g.policy||{roles:[basic()],assigned:{}})&&
    body.members.length===users.length+1&&body.members.slice(1).every(p=>users.includes(p.id));
 }
 const compare=(a,b)=>a.body.order-b.body.order||(a.body.id<b.body.id?-1:a.body.id>b.body.id?1:0);
 function channelsOk(next,base){
  if(!Array.isArray(next)||!Array.isArray(base)||!next.length||next.length>64)return false;
  const old=new Map(base.map(c=>[c.id,c]));
  return new Set(next.map(c=>c?.id)).size===next.length&&next.every(c=>{
   if(!keys(c,['id','kind','name','category','friendsOpen'])||!valid(c.id)||!['text','voice','stream'].includes(c.kind)||
    !c.name||clean(c.name,48)!==c.name)return false;
   const orig=old.get(c.id);
   return (!orig||orig.kind===c.kind)&&!!orig?.friendsOpen===!!c.friendsOpen;
  })&&base.every(c=>next.some(v=>v.id===c.id));
 }
 // Replay in a deterministic order. Every change refers to this exact
 // owner epoch. No delegate can add a role, grant an access rule, remove
 // the owner, or undo an exclusion by replaying an earlier invitation.
 function replay(c){
  const base=c.root.body,roster=new Map(base.members.map(p=>[p.id,p]));
  const removed=new Set(),applied=new Set(),invited=new Set();
  let channels=base.channels,categories=base.categories;
  for(const {body:d} of c.changes){
   if(!roster.has(d.by)||d.by===base.members[0].id)continue;
   const who=base.policy.assigned[d.by]||'member';
   const has=p=>base.policy.roles.find(r=>r.id===who)?.permissions.includes(p);
   if(d.type==='invite'&&has('inviteGroup')&&Array.isArray(d.add)&&d.add.length&&d.add.length<32&&
    d.add.every(p=>keys(p,['id','name','face'])&&valid(p.id)&&p.name&&clean(p.name,48)===p.name&&Number.isInteger(p.face)&&p.face>=0&&p.face<16)){
    for(const p of d.add){
     if(removed.has(p.id)||roster.has(p.id)||roster.size>=32)continue;
     roster.set(p.id,p);
     if(p.id===self())invited.add(d.by);
    }
   }else if(d.type==='remove'&&has('remove')&&valid(d.target)&&d.target!==d.by&&roster.has(d.target)&&
     d.target!==base.members[0].id&&!base.policy.assigned[d.target]){
    removed.add(d.target);roster.delete(d.target);
   }else if(d.type==='channels'&&has('channels')&&channelsOk(d.channels,base.channels)&&validCategories(d.categories||[])&&
    d.channels.every(x=>x.category===undefined||Number.isInteger(x.category)&&!!d.categories?.[x.category])){
    channels=d.channels;categories=d.categories;
   }else continue;
   applied.add(d.id);
  }
  return {body:{...base,members:[...roster.values()],channels,categories},applied,removed,invited};
 }
 const sent=new Map(),signing=new WeakMap(),working=new WeakSet();
 let repaint=false;
 function changed(){
  if(repaint)return;
  repaint=true;queueMicrotask(()=>{
   repaint=false;
   if(usable()&&typeof groupVoiceChanged30==='function')groupVoiceChanged30();
  });
 }
 function tell(g,to,force=false){
  const cert=freshCert(g);
  if(!active(g)||!cert||!contains(g,to)||!api.groupOnline?.(to))return;
  const key=g.gid+':'+to,tag=stamp(cert);
  if(!force&&sent.get(key)===tag)return;
  if(api.groupSend(to,{op:'state',cert}))sent.set(key,tag);
 }
 function share(g){
  if(!active(g))return;
  for(const i of ids(g))tell(g,uid(i));
  dial();changed();wake();
 }
 function publish(g){
  if(!api.groupSign||!isOwner(g)||!active(g)||freshCert(g)||signing.get(g)===g.version)return;
  const body=copy({...describe(g),policy:policy(g),epoch:nonce()});
  if(body.members.length<2)return;
  signing.set(g,body.version);
  seal('root',body).then(async root=>{
   if(!usable()||!active(g)||g.version!==body.version)return;
   const cert={root,changes:[]};
   if(!fits(cert))throw Error('Group too large');
   g.certificate=cert;
   if(await commit()){share(g);renderSoon();}
  }).catch(()=>{if(usable())toast('Подпись группы недоступна. Повторите сохранение.');})
   .finally(()=>{if(signing.get(g)===body.version)signing.delete(g);});
 }
 function afterSync(g,removed){
  g.policy=policy(g);delete g.certificate;
  changed();publish(g);
  if(removed.length)commit().then(ok=>{
   if(ok)for(const id of removed)if(!friend(id))withdraw(id,g);
  });
 }
 function delegate(g,params){
  const c=freshCert(g);
  if(!c||!api.groupSign||working.has(g)){
   toast(!c?'Для первого обновления состава дождитесь подключения владельца.':'Подождите, сохраняем предыдущее изменение.');return false;
  }
  const root=c.root.body;
  const body=copy({...params,by:self(),gid:g.gid,epoch:root.epoch,id:nonce(),order:(c.changes.at(-1)?.body.order||0)+1});
  const trial={root:c.root,changes:[...c.changes,{body}]},next=replay(trial);
  if(!next.applied.has(body.id)||body.add?.some(p=>!next.body.members.some(v=>v.id===p.id))||
    !fits(trial)||size(trial)>MAX_STATE-2048){
   toast('Изменение недоступно. Обновите состав с владельцем.');return false;
  }
  working.add(g);
  seal('change',body).then(async row=>{
   if(!usable()||!active(g)||!await install(self(),{root:c.root,changes:[...c.changes,row]},row))throw Error('Membership changed');
  }).catch(()=>{
   if(!usable()||!active(g))return;
   if(params.type==='channels'&&freshCert(g))manifest(g.owner,replay(g.certificate).body,true);
   toast('Не удалось применить изменение. Обновите список и попробуйте снова.');renderSoon();
  }).finally(()=>working.delete(g));
  return true;
 }
 function channels(g){
  if(!usable()||!active(g)||!g.channels||!can(g,'channels'))return false;
  for(const r of roomList(g)){r.cid??=nonce();r.people=[...g.members];}
  const d=describe(g);
  return delegate(g,{type:'channels',channels:d.channels,categories:d.categories});
 }
 function validRoot(b){
  const owner=typeof b?.gid==='string'&&b.gid.slice(0,32);
  return plain(b)&&b.kind==='group'&&valid(owner)&&typeof b.gid==='string'&&b.gid[32]===':'&&valid(b.gid.slice(33))&&
   valid(b.epoch)&&Number.isSafeInteger(b.version)&&b.version>=1&&Array.isArray(b.members)&&b.members.length>=2&&
   b.members.length<=32&&b.members[0]?.id===owner&&b.members.every(p=>valid(p?.id))&&
   new Set(b.members.map(p=>p.id)).size===b.members.length&&b.policy&&validPolicy(b.policy,b.members.slice(1).map(p=>p.id));
 }
 function validChange(row,base){
  const b=row?.body;
  return keys(row,['body','proof'])&&plain(row.proof)&&valid(b?.id)&&valid(b.by)&&b.by!==base.members[0].id&&
   b.epoch===base.epoch&&b.gid===base.gid&&Number.isInteger(b.order)&&b.order>=1&&b.order<=48&&
   ['invite','remove','channels'].includes(b.type)&&keys(b,['gid','by','order','epoch','id','type',
    ...(b.type==='invite'?['add']:b.type==='remove'?['target']:['channels','categories'])]);
 }
 async function install(from,cert,local=null){
  if(!Array.isArray(cert?.changes)||!fits(cert)||!validRoot(cert.root?.body)||!plain(cert.root.proof)||
    new Set(cert.changes.map(r=>r?.body?.id)).size!==cert.changes.length)return false;
  const base=cert.root.body,owner=base.members[0].id;
  let g=entity(base.gid),prev=freshCert(g);
  const ok=()=>usable()&&(!g||g.owner===owner&&g.version<=base.version&&(!g.retired||g.version<base.version))&&
    (from===self()||friend(from)||contains(g,from));
  if(!ok()||!g&&owner===self()||g&&!g.retired&&from!==owner&&!contains(g,from))return false;
  const match=p=>p&&JSON.stringify(p.root.body)===JSON.stringify(base);
  if(prev&&g.version===base.version&&!match(prev))return false;
  if(!match(prev)&&!await verify('root',owner,cert.root))return false;
  const original=new Map((match(prev)?prev.changes:[]).map(r=>[r.body.id,r]));
  for(const row of cert.changes){
   const b=row?.body;
   if(!validChange(row,base))return false;
   if(original.has(b.id)){
    if(JSON.stringify(original.get(b.id).body)!==JSON.stringify(b))return false;
   }else if(row!==local&&!await verify('change',b.by,row))return false;
  }
  // Network verification is asynchronous. Merge against the latest local
  // state and check the epoch again before publishing any membership.
  g=entity(base.gid);prev=freshCert(g);
  if(!ok()||prev&&g.version===base.version&&!match(prev))return false;
  const union=new Map((match(prev)?prev.changes:[]).map(r=>[r.body.id,r]));
  for(const row of cert.changes)if(!union.has(row.body.id))union.set(row.body.id,row);
  const merged={root:match(prev)?prev.root:cert.root,changes:[...union.values()].sort(compare)};
  if(!fits(merged))return false;
  if(stamp(prev)===stamp(merged)){
   if(from!==self()&&stamp(cert)!==stamp(prev))tell(g,from,true);
   return true;
  }
  const {body,applied,removed,invited}=replay(merged);
  if(local&&!applied.has(local.body.id))return false;
  // A peer cannot consume the finite journal with unrelated signatures.
  if(cert.changes.some(({body:d})=>!applied.has(d.id)&&!removed.has(d.by)&&!removed.has(d.target)))return false;
  if((!g||g.retired)&&(!friend(from)||from!==owner&&!invited.has(from)))return false;
  if(!body.members.some(p=>p.id===from)&&!removed.has(from))return false;
  if(!body.members.some(p=>p.id===self())){
   if(!g||g.retired||!removed.has(self())&&g.version>=base.version)return false;
   if(!manifest(owner,{kind:'retire',gid:g.gid,version:base.version},true))return false;
   await commit();changed();renderSoon();return true;
  }
  const former=g?ids(g).map(uid):[];
  if(!manifest(owner,body,true))return false;
  g=entity(base.gid);g.certificate=merged;
  if(isOwner(g))g.audience=ids(g).map(uid);
  if(!await commit()||!active(g)||g.certificate!==merged)return false;
  for(const id of former)if(removed.has(id))withdraw(id,g,merged.changes.find(x=>x.body.type==='remove'&&x.body.target===id));
  if(from!==self()&&stamp(merged)===stamp(cert))sent.set(g.gid+':'+from,stamp(merged));
  share(g);renderSoon();
  // Reissue one compact authoritative catalog while the owner is around.
  if(isOwner(g)&&merged.changes.length>=24)sync(g);
  return true;
 }
 // Only the original author can sign text. A peer can fill holes in the
 // original audience. Files and read receipts always come from source.
 const content=b=>[b.a,b.author,b.id,b.at,b.text,b.targets,b.reply||null,b.mentions||null];
 async function signText(b){
  if(b.a&&!b.file&&!b.offer&&api.groupSign)b.evidence=await api.groupSign(wire('message',content(b)));
 }
 const paths=new Map(),syncAt=new Map(),nextDial=new Map(),busy=new Map();
 const connected=(g,i)=>contains(group(g),uid(i))&&!!api.groupOnline?.(uid(i));
 const online=g=>ids(group(g)).filter(i=>connected(g,i)).length;
 function history(g,id,force=false){
  const k=g.gid+':'+id,now=Date.now();
  if(!active(g)||!contains(g,id)||!api.groupOnline?.(id)||!force&&now-(syncAt.get(k)||0)<15000)return;
  syncAt.set(k,now);
  const rows=[];
  for(const r of roomList(g)){
   const a=address(ctx.keyOf(r));
   for(const m of r.messages.slice(-96))if(m.evidence&&m.targets.includes(id)&&m.user!==SELF&&m.targets.includes(self())&&
    !m.file&&!m.offer&&can(g,'write',m.user))rows.push({a,id:m.id,at:m.at});
  }
  if(rows.length)api.groupSend(id,{op:'inventory',gid:g.gid,items:rows.sort((a,b)=>b.at-a.at).slice(0,96).map(({a,id})=>({a,id}))});
 }
 function backfill(from,b,reply){
  const g=entity(b.gid);
  if(!active(g)||!contains(g,from)||!Array.isArray(b.items)||b.items.length>96)return;
  const missing=[];
  for(const item of b.items){
   if(!valid(item?.id)||typeof item.a!=='string'||byAddress(item.a)!==g)continue;
   const r=rooms[lookup(item.a)],m=r.messages.find(m=>m.id===item.id);
   if(b.op==='inventory'){
    if(!m)missing.push({a:item.a,id:item.id});
   }else if(m?.evidence&&!m.file&&!m.offer&&m.user!==SELF&&m.targets.includes(from)&&m.targets.includes(self())&&can(g,'write',m.user)){
    reply({op:'history',row:{a:item.a,author:uid(m.user),id:m.id,at:m.at,text:m.text,targets:m.targets,
      reply:r.messages[m.reply]?.id,mentions:m.mentions,evidence:m.evidence}});
   }
  }
  if(missing.length)reply({op:'missing',gid:b.gid,items:missing.slice(0,32).reverse()});
 }
 async function historyRow(from,b){
  if(!valid(b?.id)||!valid(b.author)||!member(b.a,from)||!authorized(b.a,b.author,'write')||
    !Array.isArray(b.targets)||!b.targets.includes(from)||!b.targets.includes(self())||b.targets.length>=32||
    b.author===self()||typeof b.text!=='string'||b.text.length>3000||!plain(b.evidence)||size(b.evidence)>8192)return;
  const r=rooms[lookup(b.a)];
  if(r.messages.some(m=>m.id===b.id)||!await api.groupVerify(b.author,wire('message',content(b)),b.evidence)||
    !member(b.a,from)||!authorized(b.a,b.author,'write'))return;
  const {id,a,author,targets,at,text,reply,mentions,evidence}=b;
  applyHistory({kind:'message',a,id,author,targets,at,text,reply,mentions,evidence,quiet:true});
 }
 function ready(id){
  if(!peer(id)||!all().some(g=>contains(g,id)))return;
  const path=api.groupPath?.(id);
  if(!path)return;
  const fresh=paths.get(id)!==path;
  paths.set(id,path);nextDial.delete(id);
  for(const g of all())if(contains(g,id)){
   tell(g,id,fresh);history(g,id,fresh);
  }
  resume(id);changed();
 }
 function dial(only){
  if(!usable()||!api.groupDial)return;
  const now=Date.now();
  for(const g of only?[only]:all()){
   if(!active(g))continue;
   publish(g);
   for(const i of ids(g)){
    const id=uid(i);
    if(api.groupOnline(id)){
     if(paths.get(id)!==api.groupPath(id))ready(id);
     else tell(g,id);
    }else if(!friend(id)&&now>=(nextDial.get(id)||0)){
     if(api.groupDial(id))nextDial.set(id,now+30000);
    }
   }
  }
 }
 const groupReply=new WeakSet();
 function incoming(from,b,reply){
  if(!peer(from)||typeof reply!=='function'||!b||typeof b.op!=='string')return;
  if(b.op==='inventory'||b.op==='missing')return backfill(from,b,reply);
  if(b.op==='state'||b.op==='history'||b.op==='withdraw'){
   const count=busy.get(from)||0;
   if(count>=(b.op==='history'?36:4))return;
   busy.set(from,count+1);
   const work=b.op==='state'?install(from,b.cert):b.op==='withdraw'?retire(from,b):historyRow(from,b.row);
   return work.catch(()=>false).finally(()=>{
    const n=busy.get(from)-1;
    if(n)busy.set(from,n);else busy.delete(from);
   });
  }
  if(!valid(b.tag)||!['begin','part','ack','reject','channelFile'].includes(b.op))return;
  if(b.op==='begin'){
   const p=b.body;
   if(p?.a&&!member(p.a,from)){
    reply({op:'reject',reason:'missingGroup',tag:b.tag});return;
   }
   if(!p||!member(p.a,from)||p.author!==from||!['receipt','react','message'].includes(p.kind)||
     !Array.isArray(p.targets)||!p.targets.includes(self())||p.kind!=='receipt'&&!authorized(p.a,from,'write')){
    reply({op:'reject',tag:b.tag,reason:'groupAccess'});return;
   }
  }
  if(b.op==='channelFile'&&(!member(b.a,from)||from!==b.author&&from!==b.to))return;
  groupReply.add(reply);
  return receive(from,b,true,reply);
 }
 function lost(path){
  for(const [id,p] of paths)if(p===path){paths.delete(id);changed();}
 }
 return {list,role,can,isOwner,save,assign,remove,invite,exclude,online,connected,peer,ready,member,authorized,
  receive:incoming,lost,changed,dial,publish,afterSync,channels,validPolicy,validCatalog,policy,signText,
  repair:(a,to)=>tell(byAddress(a),to,true),active,contains,isGroup:reply=>groupReply.has(reply),enabled:typeof api.groupSign==='function'};
}
