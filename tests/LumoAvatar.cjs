'use strict';
// Fresh browser contexts, local discovery and synthetic files only.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');

const own='.my-face img',other='#friendList .friend-row img',preview='#avatarPreview';
const click=(p,action,value)=>p.locator('#frameLumo [data-do="'+action+'"]'+
 (value===undefined?'':'[data-val="'+value+'"]')+':visible').first().click();
const nav=p=>click(p,'navigate','friends');
const edit=async p=>{await p.click('#frameLumo .my-face');await click(p,'setup');};
const image=async(p,selector,src)=>{
 await p.waitForFunction(({selector,src})=>{
  const img=document.getElementById('frameLumo')?.shadowRoot.querySelector(selector);
  return img?.complete&&img.naturalWidth>0&&img.getAttribute('src')===src;
 },{selector,src});
};
async function file(p,type,color){
 const data=await p.evaluate(({type,color})=>{
  const c=document.createElement('canvas');c.width=480;c.height=160;
  const ctx=c.getContext('2d');
  ctx.fillStyle='#e33222';ctx.fillRect(0,0,480,160);
  ctx.fillStyle=color;ctx.fillRect(160,0,160,160);
  return c.toDataURL('image/'+type).split(',')[1];
 },{type,color});
 let buffer=Buffer.from(data,'base64');
 if(type==='jpeg'){
  const comment=Buffer.from('private-file-metadata');
  buffer=Buffer.concat([buffer.subarray(0,2),Buffer.from([255,254,0,comment.length+2]),comment,buffer.subarray(2)]);
 }
 return {name:'private-image.'+type,mimeType:'image/'+type,buffer};
}
async function pick(p,payload,previous){
 const chooser=p.waitForEvent('filechooser');
 await click(p,'pickAvatar');await (await chooser).setFiles(payload);
 await p.waitForSelector('#frameLumo .avatar-crop canvas');
 await click(p,'cropUse');
 const failure=await p.textContent('#frameLumo #avatarNotice');
 if(failure)throw Error(failure);
 await p.waitForFunction(previous=>{
  const root=document.getElementById('frameLumo').shadowRoot;
  const img=root.getElementById('avatarPreview');
  return img?.src.startsWith('data:image/webp;base64,')&&img.src!==previous&&img.complete&&
   img.naturalWidth===128&&img.naturalHeight===128&&!root.getElementById('submit').disabled;
 },previous||'');
 const src=await p.getAttribute('#frameLumo '+preview,'src');
 const raw=Buffer.from(src.split(',')[1],'base64');
 assert(raw.length<=6144&&raw.subarray(8,16).toString()==='WEBPVP8 ');
 assert(!raw.includes('private-file-metadata'));
 return src;
}
async function run(){
 const {browser,server,participant,errors}=await openClients();
 let phase='profiles';
 try{
  const [a,b]=await Promise.all(['Alpha','Bravo'].map(participant));
  await click(a,'setup');await a.locator('#frameLumo [data-choose-face]').click();await click(a,'avatar',4);await a.fill('#nickname','Alpha');
  const first=await pick(a,await file(a,'jpeg','#12bc32'));
  assert(await a.locator('#frameLumo '+preview).evaluate(img=>{
   const c=document.createElement('canvas');c.width=c.height=128;
   const ctx=c.getContext('2d');ctx.drawImage(img,0,0);
   return [5,64,123].every(x=>ctx.getImageData(x,64,1,1).data[1]>150);
  }),'The preview must be cropped around the centre');
  await click(a,'saveIdentity');await image(a,own,first);
  await click(b,'setup');await b.fill('#nickname','Bravo');await click(b,'saveIdentity');
  for(const p of [a,b])await p.waitForFunction(()=>!!window.discovery?.name);

  phase='request privacy';
  await a.evaluate(()=>{
   const send=RTCDataChannel.prototype.send;
   fixture.avatarMessages=[];
   RTCDataChannel.prototype.send=function(payload){
    if(typeof payload==='string'){
     const msg=JSON.parse(payload)?.pipe?.['screen-friends-v4']?.p;
     if(msg?.op==='request'||msg?.op==='friend')fixture.avatarMessages.push({
      op:msg.op,hasPhoto:!!msg.avatar,face:msg.face
     });
    }
    return send.call(this,payload);
   };
  });
  await nav(a);await nav(b);await click(b,'filter','sent');
  await click(a,'addfriend');await a.fill('#newName',await b.textContent('#codeText'));await click(a,'saveName');
  await b.locator('#frameLumo #friendList [data-do=approveFriend]').waitFor();
  // F02 requests expose the code suffix only. No local picture or custom
  // peer avatar should be loaded until the relationship is confirmed.
  assert.equal(await b.locator('#frameLumo '+other).count(),0);
  assert(await a.evaluate(()=>fixture.avatarMessages.some(m=>m.op==='request'&&m.face===4)&&fixture.avatarMessages.every(m=>!m.hasPhoto)));
  await click(b,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(b);await click(b,'filter','all');
  await image(b,other,first);
  assert(await a.evaluate(()=>fixture.avatarMessages.some(m=>m.op==='friend'&&m.hasPhoto&&m.face===4)));
  await click(b,'profile',1);await image(b,'.profile-view img',first);await click(b,'close');

  phase='invalid image';
  await edit(a);
  for(const [buffer,notice] of [[Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),'обычное изображение'],
      [Buffer.alloc(8*1024*1024+1),'размером до 8 МБ']]){
   await a.setInputFiles('#frameLumo #avatarFile',{name:'fake.png',mimeType:'image/png',buffer});
   await a.locator('#frameLumo #avatarNotice.error').filter({hasText:notice}).waitFor();await image(a,preview,first);
  }
  const large=await file(a,'png','#3344dd');large.buffer.writeUInt32BE(100000,16);
  await a.setInputFiles('#frameLumo #avatarFile',large);
  await a.locator('#frameLumo #avatarNotice.error').filter({hasText:'разрешение'}).waitFor();
  await image(a,preview,first);
  phase='custom crop';
  const chooseSide=async()=>{
   await a.setInputFiles('#frameLumo #avatarFile',await file(a,'png','#2244bb'));
   const frame=a.locator('#frameLumo .avatar-crop canvas');
   await frame.waitFor();
   await a.locator('#frameLumo #avatarZoom').fill('200');
   const r=await frame.boundingBox();
   await a.mouse.move(r.x+2,r.y+r.height/2);await a.mouse.down();
   await a.mouse.move(r.x+r.width*2,r.y+r.height/2,{steps:4});await a.mouse.up();
   assert(await frame.evaluate(c=>c.getContext('2d').getImageData(320,320,1,1).data[0]>180));
  };
  await a.setViewportSize({width:320,height:640});await chooseSide();
  assert(await a.locator('#frameLumo #dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
  await click(a,'cropReset');assert.equal(await a.locator('#frameLumo #avatarZoom').inputValue(),'100');
  await a.keyboard.press('Escape');await image(a,preview,first);
  await a.setViewportSize({width:1300,height:800});await chooseSide();await click(a,'cropUse');
  await a.waitForFunction(first=>{const img=document.getElementById('frameLumo').shadowRoot.getElementById('avatarPreview');
   return img.complete&&img.src!==first;},first);
  assert(await a.locator('#frameLumo '+preview).evaluate(img=>{
   const c=document.createElement('canvas'),g=c.getContext('2d');g.drawImage(img,0,0);
   return g.getImageData(64,64,1,1).data[0]>180;
  }));
  await click(a,'close');await edit(a);await image(a,preview,first);
  phase='cancel and replace';
  const second=await pick(a,await file(a,'png','#3344dd'),first);
  await click(a,'close');await edit(a);await image(a,preview,first);await image(b,other,first);
  const saved=await pick(a,await file(a,'webp','#bb9900'),first);
  assert(saved!==second);await click(a,'saveIdentity');
  await image(a,own,saved);await image(b,other,saved);
  phase='persistence';
  await a.reload();await image(a,own,saved);
  await b.waitForSelector('#frameLumo .friend-row .status.online');
  phase='reset';
  await edit(a);await click(a,'clearAvatar');await image(a,preview,'stream/assets/face-4.webp');
  await click(a,'saveIdentity');await image(a,own,'stream/assets/face-4.webp');await image(b,other,'stream/assets/face-4.webp');
  await edit(a);await pick(a,await file(a,'png','#778833'));
  await click(a,'avatar',9);await click(a,'saveIdentity');await image(b,other,'stream/assets/face-9.webp');
  phase='offline friend cache';
  await edit(a);const final=await pick(a,await file(a,'png','#aa2266'));await click(a,'saveIdentity');
  await image(b,other,final);
  await a.close();await b.waitForSelector('#frameLumo .friend-row .status:not(.online)',{state:'attached'});
  await b.reload();await nav(b);await image(b,other,final);
  assert.equal(errors.length,0);
  console.log('Lumo avatar OK — crop, validation, privacy, friendship, cancel, replacement, reset, restart and offline cache');
 }catch(error){
  throw Error('Lumo avatar: '+phase+' failed ('+error.name+', page errors: '+errors.length+') '+error.stack.split('\n').slice(0,4).join(' ').slice(0,280));
 }finally{server.close();await browser.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
