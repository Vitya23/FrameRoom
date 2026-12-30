// Only the active direct thread and public friend cards leave the desktop.
// Keep the desktop composer, drafts, current view and reply selection local.
const companion=(()=>{
 function has(id){
  return !!people[byUid.get(id)]?.friend&&api.relationship(id)==='friend';
 }
 function person(i){
  const {uid:id,name,face,presence}=people[i],photo=api.avatars.get(id);
  return {id,name,face,presence,avatar:photo?'data:image/webp;base64,'+photo:''};
 }
 const summary=m=>m?.text||(m?.voice?'Голосовое сообщение':m?.file?'Вложение':'');
 function snapshot(peer){
  if(!has(peer))peer='';
  const cards=friends.filter(i=>has(people[i].uid)).map(i=>{
   const k='dm'+i,last=latestMessage30(rooms[k]?.messages);
   return {...person(i),last:summary(last).slice(0,100),at:last?.at||0,unread:S.unread[k]||0};
  });
  const thread=peer?rooms['dm'+byUid.get(peer)]?.messages||[]:[];
  const messages=messageOrder30(thread).slice(-40).map(i=>thread[i]).map(m=>({
   id:m.id,text:summary(m),at:m.at,mine:m.user===SELF,unread:!!m.unread,
   status:m.user!==SELF?'':m.failed?'failed':m.read.includes(peer)?'read':m.delivered.includes(peer)?'delivered':m.sent?'sent':'pending'
  }));
  return {me:person(SELF),friends:cards.sort((a,b)=>b.at-a.at),peer,messages};
 }
 async function send(uid,text){
  if(signal.aborted||!has(uid))return false;
  const k=dm(byUid.get(uid));
  if(!await chatStore.post(k,text,null,{companion:true}))return false;
  if(!signal.aborted)render();
  return true;
 }
 function read(uid,id){
  if(!signal.aborted&&has(uid))chatStore.readFromPhone('dm'+byUid.get(uid),id);
 }
 return {snapshot,has,send,read};
})();
