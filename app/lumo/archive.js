// A backup is untrusted even after decryption. Validate the persisted model
// before restore() remaps person indices or any of the UI uses the data.
function validateHistoryCatalog(data,uid){
 const check=ok=>{if(!ok)throw Error('Invalid history catalog');};
 const id=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
 const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
 const string=(s,n)=>typeof s==='string'&&s.length<=n;
 const optional=(x,test)=>x===undefined||test(x);
 const flag=x=>optional(x,v=>typeof v==='boolean');
 const until=x=>optional(x,v=>v===-1||integer(v,0,Number.MAX_SAFE_INTEGER));
 const unique=(a,n,test)=>Array.isArray(a)&&a.length<=n&&a.every(test)&&new Set(a).size===a.length;
 const uids=a=>unique(a,chatStore.maxMembers,id);
 const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
 const schema=keys=>{
  const allowed=new Set(keys.split(' '));
  return row=>object(row)&&Object.keys(row).every(k=>allowed.has(k));
 };
 const person=schema('id name face');
 const group=schema('id name members channels owner gid version retired audience categories collapsed defaultAlerts muteUntil policy certificate');
 const room=schema('k name kind dm g owner gid cid version retired audience people friendsOpen category alertMode snoozeUntil pinnedChannel draft draftMentions reply pin messages policy certificate');
 const message=schema('id user text time at reactions unread targets delivered read reply mentions file fileId offer voice levels transcript sent delayed failed evidence arrived');
 const reaction=schema('people count mine'),mention=schema('id at n'),attachment=schema('name type size');
 const category=schema('id name');
 check(schema('version importedMobile people histories groups recent active seen pending')(data)&&data.version===1&&flag(data.importedMobile)&&
  Array.isArray(data.people)&&data.people[0]?.id===uid&&Array.isArray(data.groups)&&
  Array.isArray(data.histories)&&Array.isArray(data.pending));
 const users=new Set();
 for(const p of data.people){
  check(person(p)&&id(p.id)&&!users.has(p.id)&&string(p.name,48)&&p.name&&integer(p.face,0,15));
  users.add(p.id);
 }
 const peer=i=>integer(i,1,data.people.length-1);
 const peers=a=>unique(a,chatStore.maxMembers-1,peer);
 const gids=new Set(),channels=new Map(),histories=new Map(),files=new Map();
 const checkGroup=g=>{
  check(users.has(g.owner)&&typeof g.gid==='string'&&g.gid.startsWith(g.owner+':')&&id(g.gid.slice(33))&&
   !gids.has(g.gid)&&integer(g.version,1,Number.MAX_SAFE_INTEGER)&&optional(g.audience,uids));
  if(g.policy!==undefined||g.certificate!==undefined)check(chatStore.roles?.validCatalog(g,[uid,...(g.members||g.people).map(i=>data.people[i]?.id)].filter(id=>id!==g.owner)));
  gids.add(g.gid);
 };
 for(const [i,g] of data.groups.entries()){
  check(group(g)&&g.id===i&&string(g.name,48)&&g.name&&peers(g.members)&&flag(g.retired)&&until(g.muteUntil)&&
   (g.defaultAlerts===undefined||['all','mentions','silent'].includes(g.defaultAlerts)));
  checkGroup(g);
  const cats=g.categories===undefined?[]:g.categories;
  check(chatStore.validCategories(cats)&&cats.every(category)&&optional(g.collapsed,
   list=>unique(list,cats.length,c=>cats.some(item=>item.id===c))));
  check(Array.isArray(g.channels)&&integer(g.channels.length,1,64));
  for(const k of g.channels){
   check(typeof k==='string'&&!channels.has(k));
   channels.set(k,i);
  }
 }
 const checkMentions=(ranges,text)=>{
  if(ranges===undefined)return;
  check(typeof text==='string'&&Array.isArray(ranges)&&ranges.length<=32);
  let end=0;
  for(const v of ranges){
   check(mention(v)&&id(v.id)&&integer(v.n,2,64)&&integer(v.at,end,text.length-v.n));
   end=v.at+v.n;
  }
 };
 // Never replay old requests, group membership changes, receipts or sends.
 // An unsent message remains in the conversation for deliberate manual retry.
 const queued=new Set();
 for(const q of data.pending){
  check(id(q?.tag)&&id(q.to)&&object(q.body));
  if(q.body.kind==='message'&&q.body.author===uid&&id(q.body.id))queued.add(q.body.id);
 }
 data.pending=[];
 let messages=0;
 for(const r of data.histories){
  check(room(r)&&typeof r.k==='string'&&!histories.has(r.k)&&string(r.name,48)&&r.name&&peers(r.people)&&
   Array.isArray(r.messages)&&flag(r.retired)&&flag(r.friendsOpen)&&flag(r.pinnedChannel)&&flag(r.pin)&&
   until(r.snoozeUntil)&&optional(r.alertMode,x=>['mentions','silent','all'].includes(x))&&
   optional(r.reply,i=>integer(i,0,r.messages.length-1))&&optional(r.draft,t=>string(t,65536)));
  checkMentions(r.draftMentions,r.draft);
  histories.set(r.k,r);
  if(r.kind!=='group')check(r.policy===undefined&&r.certificate===undefined&&r.owner===undefined&&r.audience===undefined&&r.version===undefined);
  if(r.g===undefined)check(r.category===undefined&&r.cid===undefined);
  else check(optional(r.category,id));
  if(r.kind==='direct'){
   check(peer(r.dm)&&r.k==='dm'+r.dm&&r.people.length===1&&r.people[0]===r.dm&&r.g===undefined&&r.gid===undefined);
  }else if(r.kind==='group'){
   check(/^thread[a-f0-9]{32}$/.test(r.k)&&r.dm===undefined&&r.g===undefined);
   checkGroup(r);
  }else{
   check(['text','voice','stream'].includes(r.kind)&&/^chan(?:nel)?[a-f0-9]{32}$/.test(r.k)&&
    r.dm===undefined&&r.gid===undefined&&integer(r.g,0,data.groups.length-1)&&id(r.cid));
   const g=data.groups[r.g];
   // A retired channel can outlive its old category and active channel list.
   if(!r.retired)check(channels.get(r.k)===r.g&&!g.retired&&
    r.people.length===g.members.length&&r.people.every(i=>g.members.includes(i))&&
    (r.category===undefined||g.categories?.some(c=>c.id===r.category)));
  }
  const members=new Set(r.people.map(i=>data.people[i].id)),ids=new Set();
  for(const [i,m] of r.messages.entries()){
   check(message(m)&&id(m.id)&&!ids.has(m.id)&&(m.user===0||peer(m.user))&&
    string(m.text,3000)&&string(m.time,64)&&integer(m.at,1,8640000000000000)&&
    uids(m.targets)&&uids(m.delivered)&&uids(m.read)&&object(m.reactions)&&
    flag(m.unread)&&flag(m.failed)&&flag(m.delayed)&&flag(m.sent)&&optional(m.reply,j=>integer(j,-1,i-1)));
   if(m.arrived!==undefined)check(r.kind!=='direct'&&integer(m.arrived,1,8640000000000000));
   if(m.evidence!==undefined)check(r.kind!=='direct'&&object(m.evidence)&&JSON.stringify(m.evidence).length<=8192);
   messages++;ids.add(m.id);
   checkMentions(m.mentions,m.text);
   for(const [emoji,item] of Object.entries(m.reactions)){
    check(symbols.includes(emoji)&&reaction(item)&&uids(item.people)&&item.count===item.people.length&&
     item.mine===item.people.includes(uid));
   }
   if(m.offer!==undefined)check(r.g!==undefined&&m.file===undefined&&m.voice===undefined&&chatStore.channelFiles.validOffer(m.offer));
   if(m.file!==undefined){
    check(attachment(m.file)&&id(m.fileId)&&!files.has(m.fileId));
    const file=chatStore.asFile(m.file);
    check(file&&file.name===m.file.name&&file.type===m.file.type);
    files.set(m.fileId,file.size);
   }else check(m.fileId===undefined&&m.text);
   if(m.voice!==undefined){
    check(integer(m.voice,1,180)&&chatStore.voiceTypes.includes(m.file?.type)&&
     optional(m.transcript,t=>string(t,3000))&&optional(m.levels,a=>
      Array.isArray(a)&&a.length===47&&a.every(n=>integer(n,0,24))));
   }else check(m.levels===undefined&&m.transcript===undefined);
   if(m.user===0&&(!m.sent||queued.has(m.id))&&m.targets.some(to=>members.has(to)&&!m.delivered.includes(to)))m.failed=true;
  }
 }
 for(const [k,i] of channels)check(histories.get(k)?.g===i);
 const thread=k=>histories.has(k)&&histories.get(k).g===undefined;
 check(unique(data.recent,histories.size,thread)&&(data.active===''||thread(data.active)));
 check(unique(data.seen,4096,t=>typeof t==='string'&&/^[a-f0-9]{32}:[a-f0-9]{32}$/.test(t)));
 return {messages,files};
}

// Export reads records from IndexedDB. Import uses this same path to verify
// all record tags, exact file lengths and references before any transaction.
async function readBackupHistory(uid,key,read,restoring=false){
 const check=ok=>{if(!ok)throw Error('Invalid history record');};
 const limit=(ok,userMessage)=>{if(!ok)throw Object.assign(Error(userMessage),{userMessage});};
 const totalLimit=192*1024*1024,catalogLimit=32*1024*1024;
 const totalError='История с вложениями превышает 192 МиБ.';
 const catalogError='Каталог переписки превышает 32 МиБ.';
 const records=[];
 async function decrypt(id,size){
  const record=await read(id);
  check(record?.iv instanceof Uint8Array&&record.iv.length===12&&record.data instanceof ArrayBuffer);
  const {iv,data}=record;
  if(id==='catalog')limit(data.byteLength<=catalogLimit+16,catalogError);
  else check(data.byteLength===size+16);
  const bytes=await crypto.subtle.decrypt(historyCipher(uid,id,iv),key,data);
  records.push({id,iv,data});
  return new Uint8Array(bytes);
 }
 const plain=await decrypt('catalog');
 const catalog=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(plain));
 plain.fill(0);
 const {messages,files}=validateHistoryCatalog(catalog,uid);
 limit(files.size<100000,'В истории слишком много вложений для одной копии.');
 if(restoring){
  // Only the catalog changed. The referenced, sealed attachments retain
  // their original owner, IDs and authentication data.
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const utf8=new TextEncoder().encode(JSON.stringify(catalog));
  limit(utf8.length<=catalogLimit,catalogError);
  const data=await crypto.subtle.encrypt(historyCipher(uid,'catalog',iv),key,utf8);
  utf8.fill(0);
  records[0]={id:'catalog',iv,data};
 }
 // The size of each stored record includes a 12-byte IV and a 16-byte tag.
 // Bound the total before requesting any attachment. Discard each plaintext
 // immediately instead of building a second copy of the attachment archive.
 let bytes=records[0].data.byteLength+12;
 for(const size of files.values())bytes+=size+28;
 limit(bytes<=totalLimit,totalError);
 for(const [id,size] of files)(await decrypt(id,size)).fill(0);
 return {records,messages,files:files.size};
}
async function checkBackupHistory(records,uid,secret){
 if(typeof uid!=='string'||!/^[0-9a-f]{32}$/.test(uid)||!(secret instanceof Uint8Array)||secret.length!==32||
    !Array.isArray(records)||!records.length||records.length>100000)throw Error('Invalid history');
 const index=new Map();
 for(const record of records){
  const id=record?.id;
  if(typeof id!=='string'||(id!=='catalog'&&!/^[0-9a-f]{32}$/.test(id))||index.has(id))throw Error('Invalid record ID');
  index.set(id,record);
 }
 const key=await crypto.subtle.importKey('raw',secret,'AES-GCM',false,['encrypt','decrypt']);
 const checked=await readBackupHistory(uid,key,id=>index.get(id),true);
 if(checked.records.length!==records.length)throw Error('Unreferenced history record');
 return checked;
}
