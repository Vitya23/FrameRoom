'use strict';
// The same two isolated clients exercise the real storage and peer transport.
// This test never connects to an account, a delivery service or a capture device.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
const output=process.env.FR_LUMO_OUT;
// Two vector pages with distinct central pixels. No network or viewer fixture.
function samplePDF(){
 const streams=['0 0 1','1 0 0'].map(c=>c+' rg 15 15 270 150 re f\n');
 const objs=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  ...[5,6].map(x=>'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 180] /Resources << >> /Contents '+x+' 0 R >>'),
  ...streams.map(s=>'<< /Length '+s.length+' >>\nstream\n'+s+'endstream')];
 let pdf='%PDF-1.4\n',table='xref\n0 7\n0000000000 65535 f \n';
 objs.forEach((s,i)=>{table+=String(pdf.length).padStart(10,'0')+' 00000 n \n';pdf+=(i+1)+' 0 obj\n'+s+'\nendobj\n';});
 return Buffer.from(pdf+table+'trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n');
}
async function run(){
 const {participant,server,browser,errors}=await openClients();
 let pc,phone,phase='bootstrap';
 const log={};
 const q=(p,s)=>p.locator('#frameLumo '+s).first();
 const act=(p,key,scope='',value='')=>q(p,(scope?scope+' ':'')+'[data-do="'+key+'"]'+(value?'[data-val="'+value+'"]':'')+':visible').click();
 const modal=(p,k,v)=>act(p,k,'#dialog[open]',v);
 async function channelNotice(page){
  const status=q(page,'#toast.visible');
  await status.waitFor();
  assert.equal(await status.textContent(),'Канал создан');
  const shape=await status.evaluate(node=>{
   const rect=node.getBoundingClientRect(),css=getComputedStyle(node);
   return {height:rect.height,width:rect.width,left:rect.left,right:rect.right,screen:innerWidth,interactive:css.pointerEvents};
  });
  assert(shape.height>0&&shape.height<=40&&shape.width<=320,'A one-line notice must not stretch across the conversation');
  assert(shape.left>=0&&shape.right<=shape.screen);
  assert.equal(shape.interactive,'none');
 }
 const nav=(p,v)=>act(p,'navigate','.navlist',v);
 const close=p=>p.keyboard.press('Escape');
 const snap=async (p,k,session=null)=>{
  phase=k;
  await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(180);
  log[k]=await p.evaluate(()=>{
   const root=document.getElementById('frameLumo').shadowRoot;
   const area=root.querySelector('dialog[open]')||root;
   const controls=Array.from(area.querySelectorAll('button,input,select,textarea,[data-id]')).filter(el=>{
    const r=el.getBoundingClientRect();return r.height&&r.width&&r.bottom>0&&r.top<innerHeight&&getComputedStyle(el).visibility==='visible';
   });
   const visible=controls.map(el=>el.dataset.id).filter(Boolean);
   const outside=controls.filter(el=>{
    const r=el.getBoundingClientRect();return (r.left< -1||r.right>innerWidth+1)&&!el.closest('[hidden]');
   }).map(el=>el.dataset.do||el.className);
   return {visible,outside};
  });
  if(!output)return;
  fs.mkdirSync(output,{recursive:true});
  if(session){
   // Playwright normalizes page.screenshot to the original context DPR.
   // Capture directly from the emulated compositor, at the requested DPR.
   assert.equal(await q(p,'dialog[open]').count(),0);
   const {data}=await session.send('Page.captureScreenshot',{format:'png',fromSurface:true});
   const png=Buffer.from(data,'base64'),dpr=await p.evaluate(()=>devicePixelRatio);
   assert.equal(png.readUInt32BE(16),1440*dpr);assert.equal(png.readUInt32BE(20),900*dpr);
   fs.writeFileSync(path.join(output,k+'.png'),png);
  }else await p.screenshot({path:path.join(output,k+'.png'),animations:'disabled',
   mask:[p.locator('#frameLumo .my-code,#frameLumo #deviceToken,#frameLumo #deviceQr,#frameLumo [data-pair-code],#frameLumo .verifyFriend30')]});
  fs.writeFileSync(path.join(output,'surfaces.json'),JSON.stringify(log,null,1));
 };
 const scale=async(dpr,k)=>{
  const session=await pc.context().newCDPSession(pc);
  try{
   await session.send('Emulation.setDeviceMetricsOverride',{mobile:false,width:1440,height:900,deviceScaleFactor:dpr});
   assert.equal(await pc.evaluate(()=>devicePixelRatio),dpr);await snap(pc,k,session);
  }finally{await session.send('Emulation.clearDeviceMetricsOverride');await session.detach();}
 };
 const look=async id=>{
  await act(pc,'settings');await modal(pc,'appearance3');
  if(id==='C02.pattern')await q(pc,'#dialog [data-id="W06.tab.chat"]').click();
  await q(pc,'#dialog [data-id="'+id+'"]').click();await close(pc);
 };
 const setup=async(mobile,name)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(16000);await p.addInitScript(guest,mobile);await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');await q(p,'.my-face .online').waitFor();
  await nav(p,'friends');return p;
 };
 const send=async(p,text)=>{await p.fill('#compose',text);await act(p,'send','.composer');};
 const upload=async(p,name,mimeType,buffer)=>{
  const [chooser]=await Promise.all([p.waitForEvent('filechooser'),modal(p,'attachFile')]);
  await chooser.setFiles({name,mimeType,buffer});await q(p,'.composer .reply-preview').waitFor();
 };
 const skin=async(p,id)=>{
  if(p===phone){
   await act(p,'list30');await nav(p,'account');await act(p,'appearance3');
  }else{await act(p,'settings');await modal(p,'appearance3');}
  await q(p,'#dialog [data-id="W06.skin.'+id+'"]').click();await close(p);
  if(p===phone){await nav(p,'chats');await act(p,'room','.phInbox');}
  await q(p,'.history article').waitFor();
  assert.equal(await q(p,'#frUI').getAttribute('data-skin'),id);
 };
 try{
  assert(process.env.FR_FULL_WEB);
  pc=await setup(false,'Проверка на ПК');phone=await setup(true,'Длинное имя собеседника');
  phase='request';await act(phone,'addfriend');await phone.fill('#newName',await pc.textContent('#codeText'));await modal(phone,'saveName');
  await act(pc,'filter','','sent');await q(pc,'[data-do=approveFriend]').waitFor();await act(pc,'approveFriend');await snap(pc,'W080');await require('./StudioRoutes.cjs').confirmFriend(pc);
  for(const p of [pc,phone]){await act(p,'filter','','all');await q(p,'.friend-row .status.online').waitFor();}
  await act(pc,'profile','.friend-row');await snap(pc,'W078');await close(pc);
  await nav(pc,'chats');await act(pc,'composeChat');await snap(pc,'W108');await modal(pc,'select');await modal(pc,'makeThread');
  await act(phone,'dm','.friend-row');await q(pc,'#compose').waitFor();await snap(pc,'W106');
  phase='draft on file drop';
  async function drag(kind){
   await q(pc,'.conversation').evaluate((node,kind)=>{
    if(kind==='dragenter'){window.fixture.drag=new DataTransfer();fixture.drag.items.add(new File(['check'],'Черновик.txt',{type:'text/plain'}));}
    node.dispatchEvent(new DragEvent(kind,{bubbles:true,cancelable:true,dataTransfer:fixture.drag}));
   },kind);
  }
  await drag('dragenter');await q(pc,'.dropNote').waitFor();await drag('drop');
  await q(pc,'.composer .reply-preview').waitFor();assert.equal(await q(phone,'.history article').count(),0);
  await act(pc,'removeFile');await look('C09.enable');await drag('dragenter');await drag('drop');
  assert.equal(await q(pc,'.reply-preview').count(),0);await look('C09.enable');
  await act(pc,'attach');await snap(pc,'W033');await upload(pc,'График встреч.pdf','application/pdf',samplePDF());
  await snap(pc,'W101');await act(pc,'send','.composer');await q(phone,'.history .sent-file').waitFor();
  await act(pc,'filePreview30','.history');const pdfPage=async(p,num)=>{
   await p.locator('#frameLumo .pdfStatus30').filter({hasText:num+' из 2'}).waitFor();
   const pixel=await q(p,'.pdfFrame30 canvas').evaluate(c=>[...c.getContext('2d').getImageData(c.width/2,c.height/2,1,1).data]);
   assert.deepEqual(pixel,num===1?[0,0,255,255]:[255,0,0,255]);
  };
  await pdfPage(pc,1);await snap(pc,'W097');
  await q(pc,'.pdfFrame30 [data-page="1"]').click();await pdfPage(pc,2);
  await q(pc,'.pdfFrame30 [data-page="-1"]').click();await pdfPage(pc,1);await close(pc);
  await act(phone,'filePreview30','.history');await pdfPage(phone,1);await close(phone);
  console.log('PASS W097. Local PDF worker, two different rendered pages, reverse and Android preview');
  const firstFile=q(phone,'.history article');
  await phone.waitForTimeout(400);
  const point=await firstFile.locator('.row b').first().boundingBox();
  const gesture=await phone.context().newCDPSession(phone);
  await gesture.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:point.x+point.width/2,y:point.y+point.height/2}]});
  await phone.waitForTimeout(610);
  await gesture.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await gesture.detach();
  await q(phone,'#popup [data-do=reply]').waitFor();
  await phone.waitForTimeout(180);
  await act(phone,'reply','#popup');assert.match(await q(phone,'.reply-preview').innerText(),/График встреч\.pdf/);
  await send(phone,'Файл получен, проверяю.');await q(pc,'.history .quote').waitFor();
  assert.match(await q(pc,'.history .quote').innerText(),/График встреч\.pdf/);
  await snap(pc,'W095');
  for(const side of ['mine','theirs']){
   const msg=q(pc,'.history article.'+side);
   await msg.hover();
   const tools=msg.locator('.tools');
   await tools.waitFor();
   const sizes=await tools.evaluate(el=>[el,...el.querySelectorAll('button,svg')].map(node=>{
    const r=node.getBoundingClientRect();return [r.width,r.height];
   }));
   assert.deepEqual(sizes,[[64,32],[32,32],[16,16],[32,32],[16,16]],'compact reply and reaction buttons on '+side);
  }
  await act(pc,'reply','.history article.theirs');await snap(pc,'W191');await act(pc,'cancelReply');
  await scale(1.25,'W261');await scale(1.5,'W266');
  await look('C02.pattern');await snap(pc,'W192');await look('C02.pattern');
  await act(pc,'theme','.frTitle');await snap(pc,'W216');await act(pc,'theme','.frTitle');
 console.log('PASS C02, C02-L. File without a caption, quote and long sender name');
  await q(pc,'.thread-row.active').click({button:'right'});await snap(pc,'W091');await close(pc);
  const last=q(pc,'.history article.theirs p');
  await last.click({button:'right'});await snap(pc,'W093');await act(pc,'smile','#popup');await snap(pc,'W092');
  await modal(pc,'react');await q(phone,'.message-reactions .r-chip').waitFor();
  await act(pc,'findText','.chatHead');await pc.fill('#query','получен');await snap(pc,'W090');await modal(pc,'jumpMessage');
  await q(pc,'.history .msg').waitFor();
  phase='photo preview';
  const preview=await pc.evaluate(()=>{
   const c=document.createElement('canvas');c.width=460;c.height=240;
   const ctx=c.getContext('2d'),gradient=ctx.createLinearGradient(0,0,460,240);
   gradient.addColorStop(0,'#2b529d');gradient.addColorStop(1,'#cf8852');
   ctx.fillStyle=gradient;ctx.fillRect(0,0,460,240);
   return c.toDataURL().split(',')[1];
  });
  await act(pc,'attach');await upload(pc,'Обложка.png','image/png',Buffer.from(preview,'base64'));await act(pc,'send','.composer');
  await act(pc,'zoom','.history');await snap(pc,'W096');await close(pc);
  phase='audio note';
  for(const [a,b] of [[pc,phone],[phone,pc]]){
   const before=await b.locator('#frameLumo .history .note-voice').count();
   await act(a,'record','.composer');if(a===pc)await snap(pc,'W098');await modal(a,'close');
   assert.equal(await q(a,'.record-length').count(),0);
   await act(a,'record','.composer');await modal(a,'allowNote');await q(a,'.record-length:has-text("0:01")').waitFor();
   if(a===pc)await snap(pc,'W099');
   await act(a,'stopNote');await q(a,'.audioDraft [data-do=sendNote]').waitFor();
   assert.equal(await b.locator('#frameLumo .history .note-voice').count(),before);
   const wave=q(a,'.audioDraft .voiceBars');
   assert(await wave.evaluate(e=>e.children.length===90&&[...e.children].every(t=>t.offsetHeight>=4&&t.offsetWidth>0)));
   if(a===pc)await snap(pc,'W100');
   await act(a,'playNote','.audioDraft');await q(a,'.audioDraft [data-state=Pause]').waitFor();
   await q(a,'.audioDraft input[type=range]').fill('0.5');
   await act(a,'sendNote','.audioDraft');await b.locator('#frameLumo .history .note-voice').nth(before).waitFor();
   await q(a,'#compose').waitFor();console.log('PASS C06',a===pc?'Windows':'Android','cancel, stop without sending, preview, seek, send and receive');
  }
  phase='long text';
  await send(phone,'Длинная строка '+('Жюрий№1234'.repeat(32)));await q(pc,'.history .msg:has-text("Длинная строка")').waitFor();
  await snap(pc,'W107');await scale(1.25,'W265');await scale(1.5,'W270');
  await act(pc,'theme','.frTitle');await snap(pc,'W227');await act(pc,'theme','.frTitle');
  for(const [k,width,height] of [['W242',780,560],['W257',1920,1080]]){
   await pc.setViewportSize({width,height});await snap(pc,k);
   assert(await q(pc,'.history').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  }
  await pc.setViewportSize({width:1440,height:900});
  await last.hover();await act(pc,'reply','.history article.theirs');await pc.fill('#compose','Продолжим в голосовом канале');
  for(const [id,k] of [['winter','W209'],['pines','W211'],['arcade','W212'],['coast','W213'],['dawn','W214'],['orbit','W215']]){
   await skin(pc,id);assert.equal(await pc.inputValue('#compose'),'Продолжим в голосовом канале');await snap(pc,k);
  }
  await skin(pc,'base');
  for(const [id,k] of [['winter','A041'],['discord','A042']]){await skin(phone,id);await snap(phone,k);}
  await skin(phone,'base');
  console.log('PASS local theme switching and preservation of drafts');
  phase='channel settings';
  const group=async name=>{await act(pc,'newgroup');await pc.fill('#newName',name);await modal(pc,'saveName');await q(pc,'#compose').waitFor();};
  await drag('dragenter');
  await group('Клуб выходного дня');await drag('drop');assert.equal(await q(pc,'.composer .reply-preview').count(),0);
  console.log('PASS C09 file preview, disabled option and change of recipient');
  await act(pc,'more','.chatHead');await act(pc,'addMembers','#popup');await modal(pc,'select');await modal(pc,'saveMembers');
  await act(phone,'list30');await nav(phone,'channels');
  await q(phone,'.group-indent [data-do=room]').waitFor();await act(phone,'room','.group-indent');await q(phone,'#compose').waitFor();
  await snap(phone,'A006');await pc.fill('#compose','@Дл');await q(pc,'#mentionList [data-do=mention]').waitFor();await snap(pc,'W115');
  const verifyPicker=async p=>{
   const popup=q(p,'#mentionList'),line=popup.locator('[aria-selected=true]');
   const [input,menu,entry]=await Promise.all([q(p,'.inputbox').boundingBox(),popup.boundingBox(),line.boundingBox()]);
   assert(Math.abs(menu.width/input.width-.90)<.015&&Math.abs(menu.y+menu.height-input.y)<=2,JSON.stringify({input,menu}));
   assert.equal(entry.height,44);assert.equal((await line.locator('.avatar').boundingBox()).width,24);
  };
  await verifyPicker(pc);await act(pc,'mention','#mentionList');
  await pc.keyboard.press('Comma');
  assert.match(await pc.inputValue('#compose'),/\S,$/);
  await pc.keyboard.insertText(' общее собрание');await act(pc,'send','.composer');
  await q(phone,'.history .mention-self').waitFor();
  for(const p of [pc,phone]){
   const tag=q(p,'.history .body-text .mention');
   const look=await tag.evaluate(el=>{
    const s=getComputedStyle(el.querySelector('.tag'));
    return [s.fontSize,s.lineHeight,s.fontWeight,s.padding,s.borderRadius,s.color,s.backgroundColor,el.nextSibling?.textContent];
   });
   assert.deepEqual(look.slice(0,5),['12px','18px','600','2px 7px','6px']);
   assert.notEqual(look[6],'rgba(0, 0, 0, 0)');assert.notEqual(look[5],look[6]);assert.match(look[7],/^, /);
  }
  await phone.fill('#compose','@');await verifyPicker(phone);await phone.fill('#compose','');
  await pc.bringToFront();await pc.evaluate(()=>{Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true});dispatchEvent(new Event('offline'));});
  await send(pc,'Канал вне сети');await q(pc,'.history .entry:has-text("Канал вне сети")').waitFor();
  await pc.evaluate(()=>{delete navigator.onLine;dispatchEvent(new Event('online'));});
  await q(phone,'.history .entry:has-text("Канал вне сети")').waitFor();assert.equal(await pc.inputValue('#compose'),'');
  await phone.evaluate(()=>{Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true});dispatchEvent(new Event('offline'));});
  await send(phone,'На телефоне вне сети');await q(phone,'.history .entry:has-text("На телефоне вне сети")').waitFor();
  await snap(phone,'A007');await phone.evaluate(()=>{delete navigator.onLine;dispatchEvent(new Event('online'));});
  await q(pc,'.history .entry:has-text("На телефоне вне сети")').waitFor();assert.equal(await phone.inputValue('#compose'),'');
  phase='clipboard photo in channel';
  for(const [sender,peer] of [[pc,phone],[phone,pc]]){
   await sender.bringToFront();
   await sender.fill('#compose','Подпись к снимку');
   await sender.evaluate(portrait=>{
    const canvas=document.createElement('canvas');canvas.width=318;canvas.height=portrait?620:180;
    const ctx=canvas.getContext('2d'),fill=ctx.createLinearGradient(0,0,318,canvas.height);
    fill.addColorStop(0,'#013351');fill.addColorStop(1,'#16988a');ctx.fillStyle=fill;ctx.fillRect(0,0,318,canvas.height);
    ctx.fillStyle='white';ctx.font='22px sans-serif';ctx.fillText('FrameRoom',18,34);
    ctx.fillRect(12,canvas.height-12,294,4);
    return new Promise(resolve=>canvas.toBlob(png=>{
     const data=new DataTransfer();data.items.add(new File([png],'image.png',{type:portrait?'application/octet-stream':'image/png'}));
     document.getElementById('frameLumo').shadowRoot.querySelector('#compose').dispatchEvent(
      new ClipboardEvent('paste',{clipboardData:data,cancelable:true,bubbles:true}));resolve();
    }));
   },sender===pc);
   await q(sender,'.composer .reply-preview img').waitFor();
   await act(sender,'send','.composer');
   const picture=q(peer,'.entry.theirs:has-text("Подпись к снимку") .picture img');
   await picture.waitFor();
   const dimensions=await picture.evaluate(async img=>{
    await img.decode();const bounds=img.getBoundingClientRect();
    return [img.naturalWidth,img.naturalHeight,getComputedStyle(img).objectFit,bounds.width,bounds.height];
   });
   assert.deepEqual(dimensions.slice(0,3),[318,sender===pc?620:180,'contain']);
   assert(dimensions[3]>0&&dimensions[4]>0);
   if(process.env.FR_CHAT_CHECK){
    await picture.scrollIntoViewIfNeeded();
    await peer.screenshot({path:path.join(process.env.FR_CHAT_CHECK,sender===pc?'android-chat.png':'pc-chat.png')});
   }
   assert.equal(await q(peer,'.history .channel-file').count(),0);
  }
  console.log('PASS channel clipboard PNG with caption opens inline on Windows and Android');
  await act(pc,'attach');await snap(pc,'W198');await upload(pc,'Повестка.txt','text/plain',Buffer.from('Synthetic file'));
  await act(pc,'send','.composer');await q(phone,'.history .channel-file').waitFor();await snap(pc,'W035');await snap(phone,'A006');
  await scale(1.25,'W262');await scale(1.5,'W267');await act(pc,'theme','.frTitle');await snap(pc,'W217');await act(pc,'theme','.frTitle');
  await act(pc,'groupMenu30');await snap(pc,'W109');await act(pc,'groupAlerts30','#dialog');
  await q(pc,'#dialog [data-id="G06.pause1"]').click();await snap(pc,'W204');await q(pc,'#dialog [data-id="G06.resume"]').click();await close(pc);
  await act(pc,'channelAlerts','.chatHead');await q(pc,'#dialog [data-id="G06.pause1"]').click();
  await snap(pc,'W113');await q(pc,'#dialog [data-id="G06.resume"]').click();await close(pc);
  console.log('PASS C04-2, C07 and G05. Queued offline sends on both clients and explicit channel file from PC');
  phase='delivery state';
  await act(pc,'delivery30','.history .mine');await snap(pc,'W094');await q(pc,'[data-id="C04.retry"]').click();
  const fileCheck=async(p,k)=>{
   phase='channel source '+k;
   const start=await p.locator('#frameLumo [data-do=channelStop]').count();
   const parts={name:'Планы.txt',mimeType:'text/plain',buffer:Buffer.alloc(24576,71)};
   for(let n=1;n<=2;n++){
    await act(p,'attach');await upload(p,parts.name,parts.mimeType,parts.buffer);await act(p,'send','.composer');
    await p.locator('#frameLumo [data-do=channelStop]').nth(start+n-1).waitFor();
   }
   const entry=p.locator('#frameLumo .history .channel-file:has-text("Планы.txt"):has([data-id="C08.revoke"])');
   assert.equal(await entry.count(),2);await snap(p,k);
   await entry.nth(0).locator('[data-do=channelStop]').click();
   const restore=entry.nth(0).locator('[data-do=channelRestore30]');
   await restore.waitFor();await entry.nth(1).locator('[data-do=channelStop]').waitFor();
   await restore.click();if(p===pc)await snap(p,'W105');await close(p);await restore.click();
   const choose=async item=>{
    const [file]=await Promise.all([p.waitForEvent('filechooser'),q(p,'#dialog [data-id="C08.pick"]').click()]);
    await file.setFiles(item);
   };
   await choose({...parts,buffer:Buffer.from('x')});await q(p,'#dialog [role=alert]:visible').waitFor();
   await entry.nth(1).locator('[data-do=channelStop]').waitFor();await choose(parts);
   await entry.nth(0).locator('[data-do=channelStop]').waitFor();assert.equal(await entry.locator('[data-do=channelStop]').count(),2);
  };
  await fileCheck(pc,'W036');await fileCheck(phone,'A030');
  assert.equal(await phone.locator('#frameLumo .history .theirs [data-id="C08.revoke"]').count(),0);
  await act(pc,'channelDownload','.history');await snap(pc,'W102');
  // Hold the second write in a memory sink. The displayed percentage must
  // come from the actual bytes already written through the peer connection.
  await pc.evaluate(()=>{window.FrameChannelDownload=async()=>({
   async write(){if(window.wroteOnce)await new Promise(ok=>window.finishWrite=ok);window.wroteOnce=true;},
   async close(){window.saved=true;},async abort(){window.cancelled=true;}
  });});
  await q(pc,'[data-id="C07.begin"]').click();
  await q(pc,'.channel-file progress[value="12288"]').waitFor();await snap(pc,'W103');
  await pc.waitForFunction(()=>!!window.finishWrite);await pc.evaluate(()=>window.finishWrite());
  await pc.waitForFunction(()=>window.saved);await q(pc,'.channel-file progress').waitFor({state:'detached'});
  await q(phone,'.history .channel-file [data-do=channelStop]').click();
  await act(pc,'channelDownload','.history');await q(pc,'[data-id="C07.begin"]').click();
  await q(pc,'.channel-file .note.warn').waitFor();await snap(pc,'W104');
  assert.equal(await pc.evaluate(()=>window.cancelled),true);
  console.log('PASS W103 W104. Progress, saved, publisher withdrawal and retry prompt');
  await act(phone,'channelAlerts','.roomUtility');
  await q(phone,'[data-id="G06.mode"]').selectOption('all');
  await q(phone,'[data-id="G06.level.1"]').click();await q(phone,'[data-id="G06.pause0"]').click();
  await q(phone,'[data-id="G06.resume"]').click();await q(phone,'[data-id="G06.level.0"]').click();
  assert.equal(await q(phone,'[data-id="G06.mode"]').inputValue(),'all');await close(phone);
  console.log('PASS C04, C08. Per-message stop, cancel, mismatch, restore on two platforms');
  await act(pc,'newCategory');await pc.fill('#categoryName','Планирование');await modal(pc,'saveCategory');
  await act(pc,'newchannel');await modal(pc,'kind','voice');await pc.fill('#newName','Планы на неделю');await modal(pc,'saveName');
  await q(pc,'.voice-lobby').waitFor();await channelNotice(pc);await snap(pc,'W118');
  await act(pc,'channelAccess','.channel-row');await snap(pc,'W111');await modal(pc,'configBell30');
  await modal(pc,'setChannelAlerts','mentions');await modal(pc,'configPin30');await modal(pc,'toggleAccess');
  await q(pc,'#channelDestination').selectOption({label:'Планирование'});await modal(pc,'saveAccess');
  await q(pc,'.pinned-channels').waitFor();
  await act(pc,'channelAccess','.channel-row');assert.equal(await q(pc,'#channelDestination option:checked').innerText(),'Планирование');
  assert.equal(await q(pc,'#dialog [data-id="G04.gate"]').getAttribute('aria-checked'),'false','Guests should still be allowed after reopening');await close(pc);
  await group('Вторая группа');await pc.keyboard.press('Control+k');await pc.fill('#query','Планы на неделю');
  await snap(pc,'W089');await pc.fill('#query','Клуб выходного дня');await snap(pc,'W182');
  await pc.fill('#query','Планы на неделю');await modal(pc,'room');await q(pc,'#compose').waitFor();
  await snap(pc,'W114');assert.equal(await q(pc,'.dock').count(),0);
  assert.match(await q(pc,'.groupCover').innerText(),/Клуб выходного дня/);
  console.log('PASS C01, G02, G04, G06. Another group, access, pin and opening voice chat without joining');
  await act(pc,'newchannel');await modal(pc,'kind','stream');await pc.fill('#newName','Вечерний эфир');await modal(pc,'saveName');
  await q(pc,'.no-broadcast [data-do=share]').waitFor();await channelNotice(pc);await snap(pc,'W119');
  await act(pc,'room','.group-indent');await q(pc,'#compose').waitFor();await snap(pc,'W117');
  await skinForGroup('discord');await snap(pc,'W210');await skinForGroup('base');
  async function skinForGroup(id){
   await act(pc,'settings');await modal(pc,'appearance3');await q(pc,'#dialog [data-id="W06.skin.'+id+'"]').click();await close(pc);
  }
  phase='group editor';
  await act(pc,'newgroup');await pc.fill('#newName','Проверка состава');
  await q(pc,'[data-id="G01.choose"]').click();await modal(pc,'saveName');
  await act(pc,'groupMenu30');await q(pc,'[data-id="G01.rename"]').fill('Состав команды');
  await q(pc,'[data-id="G01.exclude"]').click();await q(pc,'[data-id="G01.cancel"]').click();
  assert.equal(await q(pc,'[data-id="G01.rename"]').inputValue(),'Состав команды');
  await q(pc,'[data-id="G01.save"]').click();await q(pc,'.groupCover:has-text("Состав команды")').waitFor();
  await act(pc,'groupMenu30');await q(pc,'[data-id="G01.exclude"]').click();await q(pc,'[data-id="G01.confirm"]').click();
  assert.equal(await q(pc,'[data-id="G01.exclude"]').count(),0);await close(pc);
  phase='private report';
  await act(pc,'settings');await modal(pc,'help30');await modal(pc,'report30');
  await pc.fill('#issue30','Проверка описания');await snap(pc,'W165');await modal(pc,'prepareReport30');
  const report=await pc.inputValue('#localReport30');
  assert.ok(report.includes('Проверка описания')&&!report.includes('Состав команды')&&!report.includes('Клуб выходного дня'));
  await close(pc);
  console.log('PASS G01 creation, member management, cancellation, rename, removal and P04 report preview');
  assert.deepEqual(errors,[]);
  assert.deepEqual(Object.entries(log).filter(([,v])=>v.outside.length).map(([k,v])=>[k,v.outside]),[]);
 }catch(e){console.error('FAIL',phase,e.message.slice(0,450),errors.slice(0,2));process.exitCode=1;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
