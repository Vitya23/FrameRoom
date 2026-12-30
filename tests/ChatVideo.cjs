'use strict';
// Synthetic peers and fake native IPC. No requests to video services.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const app=read('app/lumo/video-links.js');
const resolver=vm.runInNewContext(app.slice(0,app.indexOf('const videoLinks30='))+'createVideoResolver30',{URL,URLSearchParams});
const links=resolver(read('src/ChatVideo.rules'));
const share='https://youtu.be/ABC_1234-xy?t=1m23s&si=discard';
const movie='https://www.youtube-nocookie.com/embed/ABC_1234-xy?playsinline=1&autoplay=1&start=83';
const mp4='https://cdn.discordapp.com/attachments/1/2/test.MP4?ex=123&sig=abc';
function parse(){
 assert.equal(links('Посмотри ('+share+').')[0].src,movie);
 assert.equal(links('youtube.com/watch?v=ABC_1234-xy#t=83')[0].src,movie);
 assert.equal(links('https://m.youtube.com/shorts/ABC_1234-xy')[0].kind,'youtube');
 assert.equal(links('https://vk.com/feed?z=video-12_345%2Ffeed')[0].src,'https://vkvideo.ru/video_ext.php?oid=-12&id=345&autoplay=1');
 assert.equal(links('vkvideo.ru/clip-12_345')[0].kind,'vk');
 assert.equal(links('https://rutube.ru/video/'+'a'.repeat(32)+'/')[0].kind,'rutube');
 assert.equal(links('https://vimeo.com/8642/abcd012345')[0].src,'https://player.vimeo.com/video/8642?h=abcd012345&dnt=1&autoplay=1');
 assert.equal(links(mp4)[0].src,mp4);
 assert.equal(links(share+' '+share).length,1);
 assert.equal(links([share,mp4,'vimeo.com/123','vk.com/video1_123'].join('\n')).length,3);
 for(const bad of ['https://127.0.0.1/v.mp4','http://cdn.discordapp.com/a.mp4','file:///tmp/v.mp4',
  'https://evil.cdn.discordapp.com/a.webm','https://i.imgur.com/v.mp4.exe','https://cdn.discordapp.com/a.svg',
  'https://evil.invalid/redirect?url='+share,'https://evil.invalid?url='+share,'https://www.youtube.com.evil.invalid/watch?v=ABC_1234-xy',
  'https://evil@youtu.be/ABC_1234-xy','https://youtu.be:8080/ABC_1234-xy','https://youtube.com/watch?v=%22%3E',
  'https://youtu.be/abc','https://vkvideo.ru/video_ext.php?oid=-1&id=1&hash=bad','https://example.org/video.mp4',
  'https://vk.com/video-12_34x','ftp://youtu.be/ABC_1234-xy','https://cdn.discordapp.com/a.mp4?x='+'a'.repeat(2048)])
  assert.equal(links(bad).length,0,bad.slice(0,80));
 console.log('PASS link parser, timecodes, deduplication, limits, malformed and untrusted sources');
}
function mock(phone){
 window.clipCommands=[];window.posterCommands=[];
 Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.clipText=text;}}});
 function observe(m,reply){
  if(m.op!=='chatVideo')return false;
  if(m.command==='poster'){
   window.posterCommands.push(m);
   reply({type:'chatVideoPoster',token:m.token,title:'За горизонтом · короткометражный фильм',image:window.coverFixture});
   return true;
  }
  window.clipCommands.push(m);
  if(m.command==='open'){
   window.clipReply=(state,token=m.token)=>reply({type:'chatVideoState',state,token});
   window.clipReply('ready');
  }
  return true;
 }
 if(phone){window.testChannel={port:observe};return;}
 window.frameRoomDesktop=window.frameRoomVideoLinks=true;
 const target=new EventTarget(),old=window.chrome.webview.postMessage;
 window.chrome.webview={
  addEventListener:target.addEventListener.bind(target),removeEventListener:target.removeEventListener.bind(target),
  postMessage(raw){
   if(!raw.startsWith('frameroom:clip:'))return old(raw);
   observe(JSON.parse(raw.slice('frameroom:clip:'.length)),m=>setTimeout(()=>target.dispatchEvent(
    new MessageEvent('message',{data:m.type==='chatVideoPoster'?'frameroom:poster:'+JSON.stringify(m):'frameroom:clip:'+m.token+':'+m.state})),4));
  }
 };
}
async function run(){
 const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
 const {participant,browser,server,errors}=await openClients();
 const q=(p,s)=>p.locator('#frameLumo '+s).first();
 const act=(p,key,scope='',value='')=>q(p,(scope?scope+' ':'')+'[data-do="'+key+'"]'+(value?'[data-val="'+value+'"]':'')+':visible').click();
 const modal=(p,key)=>act(p,key,'#dialog[open]');
 const nav=(p,v)=>act(p,'navigate','.navlist',v);
 const send=async(p,text)=>{await p.fill('#compose',text);await act(p,'send','.composer');};
 const commands=p=>p.evaluate(()=>clipCommands);
 const unexpected=[];
 const setup=async(mobile,name)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(10000);
  p.on('request',r=>{if(/youtube|youtu\.be|rutube|vimeo|vkvideo|cdn\.discordapp/.test(r.url()))unexpected.push(r.url());});
  await p.addInitScript(s=>window.coverFixture=s,fs.readFileSync(path.join(__dirname,'../app/stream/assets/film.webp')).toString('base64'));
  await p.addInitScript('('+guest.toString()+')('+mobile+');('+mock.toString()+')('+mobile+');');
  await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');await q(p,'.my-face .online').waitFor();
  await nav(p,'friends');return p;
 };
 const snap=async(p,key)=>{
  if(process.env.FR_VIDEO_OUT)await p.screenshot({path:path.join(process.env.FR_VIDEO_OUT,key+'.png'),animations:'disabled',
    mask:[p.locator('#frameLumo .my-code,#frameLumo #deviceToken,#frameLumo #deviceQr,#frameLumo [data-pair-code]')]});
 };
 let pc,phone,friend,step='init';
 try{
  assert(process.env.FR_FULL_WEB);
  pc=await setup(false,'Алексей');phone=await setup(true,'Вера');
  step='contacts';
  await act(phone,'addfriend');await phone.fill('#newName',await pc.textContent('#codeText'));await modal(phone,'saveName');
  await act(pc,'filter','','sent');await act(pc,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(pc);
  for(const p of [pc,phone]){await act(p,'filter','','all');await q(p,'.friend-row .status.online').waitFor();}
  await act(pc,'dm','.friend-row');await act(phone,'dm','.friend-row');
  step='message';
  if(process.env.FR_VIDEO_OUT)await phone.waitForTimeout(3100);
  await pc.fill('#compose','Посмотри этот момент 👇\n'+share);
  await q(pc,'.lv-draft:not([hidden])').waitFor();
  assert.equal(await pc.evaluate(()=>posterCommands.length),0,'no requests while typing');
  await snap(pc,'Video-draft');await act(pc,'send','.composer');
  for(const p of [pc,phone]){
   step=(p===pc?'Windows':'Android')+' card';
   await q(p,'.history .lv-youtube').waitFor();
   await q(p,'.lv-real .lv-photo').waitFor();
   assert.equal(await q(p,'.lv-caption').textContent(),'За горизонтом · короткометражный фильм');
   assert.match(await q(p,'.lv-head').textContent(),/1:23/);
   assert.equal(await p.evaluate(()=>posterCommands.length),p===pc?1:0);
   assert.equal(await q(p,'.lv-photo').evaluate(img=>img.naturalWidth),384);
   assert.equal(await q(p,'.has-clip .body-text').textContent(),'Посмотри этот момент 👇');
   assert.equal(await q(p,'.linkVideo30 :is(iframe,video)').count(),0);
   assert.equal((await commands(p)).length,0);
   await snap(p,p===pc?'Video-Windows':'Video-Android');
   if(p===pc&&process.env.FR_VIDEO_OUT)await p.screenshot({clip:await q(p,'.lv-youtube').boundingBox(),path:path.join(process.env.FR_VIDEO_OUT,'Video-card.png'),animations:'disabled'});
   await act(p,'clipCopy');assert.equal(await p.evaluate(()=>clipText),share);
   step+=' playback';
   await act(p,'clipPlay');
   await p.waitForFunction(()=>clipCommands.some(x=>x.command==='open'));
   const [opening]=await commands(p);
   assert.equal(opening.kind,'youtube');assert.equal(opening.url,movie);
   assert.ok(opening.rect.length===8&&opening.rect.slice(4).every(n=>n>=0&&n<=10000));
   assert.deepEqual(Object.keys(opening).sort(),['command','kind','op','rect','token','url']);
   assert.equal(await q(p,'.lv-active .lv-poster').isVisible(),false);
   await act(p,'clipWide','.lv-head');
   await q(p,'#dialog.lv-sheet .lv-large').waitFor();
   await p.waitForFunction(()=>clipCommands.some(x=>x.command==='place'));
   await p.keyboard.press('Escape');
   await q(p,'#dialog.lv-sheet[open]').waitFor({state:'hidden'});
   await q(p,'.lv-active').waitFor();
   await p.evaluate(()=>clipReply('closed','00000000-0000-0000-0000-000000000000'));
   await p.waitForTimeout(80);
   await act(p,'clipClose');await q(p,'.lv-active').waitFor({state:'detached'});
   assert.equal((await commands(p)).at(-1).command,'close');
  }
  step='continue after update';
  await act(pc,'clipPlay');await pc.waitForFunction(()=>clipCommands.filter(m=>m.command==='open').length===2);
  await send(phone,'Вижу!');await pc.getByText('Вижу!',{exact:true}).first().waitFor();
  await pc.waitForTimeout(120);
  assert.equal((await commands(pc)).filter(m=>m.command==='open').length,2);
  await q(pc,'.lv-active').waitFor();
  await pc.evaluate(()=>clipReply('error'));await q(pc,'.lv-active').waitFor({state:'detached'});
  await act(phone,'clipPlay');await act(phone,'list30');
  await phone.waitForFunction(()=>clipCommands.filter(m=>m.command==='close').length===2);
  console.log('PASS private PC / Android, click only, scoped IPC, expand, return, re-render, late events, leave and failure');
  step='third member';
  friend=await setup(true,'Михаил');
  await nav(pc,'friends');
  await act(friend,'addfriend');await friend.fill('#newName',await pc.textContent('#codeText'));await modal(friend,'saveName');
  await act(pc,'filter','','sent');await act(pc,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(pc);
  await act(friend,'filter','','all');await q(friend,'.friend-row .status.online').waitFor();
  await nav(pc,'chats');
  step='group';
  await act(pc,'newgroup');await pc.fill('#newName','Киноклуб');await modal(pc,'saveName');await q(pc,'#compose').waitFor();
  await act(pc,'more','.chatHead');await act(pc,'addMembers','#popup');const pick=pc.locator('#frameLumo #dialog[open] [data-do=select]');
  await pick.nth(1).waitFor();await pick.nth(0).click();await pick.nth(1).click();await modal(pc,'saveMembers');
  await nav(phone,'channels');await act(phone,'room','.group-indent');await q(phone,'#compose').waitFor();
  await nav(friend,'channels');await act(friend,'room','.group-indent');await q(friend,'#compose').waitFor();
  const before=await phone.evaluate(()=>testPushOps.length);
  const beforeFriend=await friend.evaluate(()=>testPushOps.length);
  await friend.evaluate(()=>{
   window.noDirect=true;
   const proto=Object.getPrototypeOf([...discoveries.values()][0]);
   for(const method of ['view','accept']){
    const original=proto[method];
    proto[method]=async function(...args){if(window.noDirect)throw Error('Fixture offline');return original.apply(this,args);};
   }
   for(const d of discoveries.values())for(const pair of d.connections.values())for(const c of Object.values(pair))c.pc.close();
   Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true});dispatchEvent(new Event('offline'));
  });
  await phone.waitForTimeout(500);
  step='offline group cover';
  await send(phone,'https://vkvideo.ru/video-123_456');
  for(const p of [pc,phone])await q(p,'.lv-vk.lv-real').waitFor();
  assert.equal(await phone.evaluate(()=>posterCommands.length),1);
  assert.equal(await pc.evaluate(()=>posterCommands.length),1);
  await friend.waitForTimeout(900);
  assert.equal(await q(friend,'.lv-vk').count(),0,'peer remains offline before reconnect');
  await friend.evaluate(()=>{window.noDirect=false;delete navigator.onLine;dispatchEvent(new Event('online'));dispatchEvent(new Event('focus'));});
  await q(friend,'.lv-vk.lv-real').waitFor({timeout:25000});
  await q(friend,'.lv-real img').evaluate(img=>img.decode());
  assert.equal(await friend.evaluate(()=>posterCommands.length),0);
  assert.equal(await q(phone,'.lv-vk .lv-photo').getAttribute('src'),await q(friend,'.lv-vk .lv-photo').getAttribute('src'));
  assert.equal(await q(phone,'.lv-vk .lv-caption').textContent(),await q(friend,'.lv-vk .lv-caption').textContent());
  assert.deepEqual(await friend.evaluate(n=>testPushOps.slice(n),beforeFriend),[]);
  if(process.env.FR_VIDEO_OUT)await friend.waitForTimeout(1100);
  await snap(friend,'Video-group');
  console.log('PASS three peers, Android sender via group owner on PC to reconnected Android friend, same title and pixels, no receiver fetch');
  step='group player';
  await act(pc,'clipPlay','.lv-vk');await pc.waitForFunction(()=>clipCommands.some(m=>m.kind==='vk'));
  await send(pc,mp4);await q(phone,'.lv-file').waitFor();
  await act(phone,'clipWide','.lv-file');await q(phone,'#dialog.lv-sheet').waitFor();await phone.waitForFunction(()=>clipCommands.some(m=>m.kind==='file'));
  assert.equal((await commands(phone)).filter(m=>m.kind==='file')[0].url,mp4);
  await phone.setViewportSize({width:844,height:390});
  await phone.waitForTimeout(240);
  const wide=await q(phone,'.lv-large').boundingBox();
  assert(wide&&wide.width>480&&wide.height>=200&&wide.y+wide.height<=391,JSON.stringify(wide));
  await phone.setViewportSize({width:390,height:844});
  await phone.waitForTimeout(240);
  await phone.keyboard.press('Escape');await q(phone,'.lv-file.lv-active').waitFor();
  await phone.waitForTimeout(120);
  assert.deepEqual(await phone.evaluate(n=>testPushOps.slice(n),before),[],'group clips must stay off push');
  await phone.evaluate(()=>{const root=document.getElementById('frameLumo');root.hidden=true;});
  await phone.waitForFunction(()=>clipCommands.at(-1)?.command==='close');
  console.log('PASS Android landscape, portrait, hide, no group push');
  await friend.fill('#compose','https://vimeo.com/1234567');
  await act(friend,'skipCover');await act(friend,'send','.composer');
  await q(pc,'.lv-vimeo').waitFor();assert.equal(await friend.evaluate(()=>posterCommands.length),0);
  await send(friend,'https://vimeo.com/1234567/abcdef1234');
  await friend.waitForTimeout(300);assert.equal(await friend.evaluate(()=>posterCommands.length),0);
  step='private setting and restart';
  await require('./StudioRoutes.cjs').settings(friend);await modal(friend,'access');
  await modal(friend,'posterPreference');
  assert.equal(await q(friend,'[data-do=posterPreference]').getAttribute('aria-checked'),'false');
  await friend.waitForTimeout(400);
  await friend.reload();await q(friend,'.my-face .online').waitFor();
  await nav(friend,'channels');await act(friend,'room','.group-indent');await q(friend,'#compose').waitFor();
  await q(friend,'.lv-vk.lv-real').waitFor();
  assert.equal(await friend.evaluate(()=>posterCommands.length),0,'no refetch on restart');
  await friend.fill('#compose',share);
  assert.equal(await q(friend,'.lv-draft').isVisible(),false);
  await act(friend,'send','.composer');await q(friend,'.lv-youtube').waitFor();
  assert.equal(await friend.evaluate(()=>posterCommands.length),0,'disabled preference survives restart');
  console.log('PASS encrypted poster cache and sender preference survive restart, no fetch while typing, skipped, disabled or private');
  assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);
  console.log('PASS group links both ways, no external preview requests');
 }catch(e){
  console.error('FAIL',step,e.message.slice(0,360),errors.slice(0,2));
  for(const p of [pc,phone,friend])if(p){await snap(p,p===pc?'PC-error':'Phone-error');console.error((await commands(p)).slice(-2),await p.evaluate(()=>posterCommands.length));}
  throw e;
 }finally{await browser.close();server.close();}
}
parse();
if(process.argv.includes('--ui'))run().catch(()=>{process.exitCode=1;});
