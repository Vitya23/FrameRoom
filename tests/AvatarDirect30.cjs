'use strict';
// Isolated profiles, in-memory discovery and synthetic files. No account
// tokens, chat logs, real devices or system calls leave the test fixture.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
const {confirmFriend,listIfNeeded}=require('./StudioRoutes.cjs');
const out=process.env.FR_LUMO_OUT;
async function run(){
 const {participant,server,browser,errors}=await openClients();
 const q=(p,sel)=>p.locator('#frameLumo '+sel).first();
 const act=(p,action,scope='#app',value='')=>q(p,scope+' [data-do="'+action+'"]'+(value?'[data-val="'+value+'"]':'')+':visible').click();
 const modal=(p,k)=>act(p,k,'#dialog[open]');
 const close=async p=>{await p.keyboard.press('Escape');await q(p,'#dialog[open]').waitFor({state:'hidden'});};
 const filter=(p,value='all')=>act(p,'filter','#app',value);
 const friends=async p=>{await listIfNeeded(p);await act(p,'navigate','#app .navlist','friends');await filter(p);};
 const row=name=>'.friend-row:has-text("'+name+'")';
 const shot=async(p,k,animations='disabled')=>{
  if(!out)return;
  fs.mkdirSync(out,{recursive:true});await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(210);
  await p.screenshot({path:path.join(out,k+'.png'),animations});
 };
 let phase='setup';
 const setup=async(mobile,name)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
  await p.addInitScript(()=>{
   addEventListener('DOMContentLoaded',()=>{
    const open=createFrameLumo;
    window.createFrameLumo=api=>{
     window.hdPort=api.avatars.direct;window.hdEvents=[];
     hdPort.subscribe((id,type,data)=>{if(data?.op!=='frame'||!data.n)hdEvents.push(type+(data?.op||''));});
     return open(api);
    };
   });
   const send=RTCDataChannel.prototype.send;
   window.hdTest={packets:0,requests:0,bytes:0,max:0,versions:[],replays:0};
   RTCDataChannel.prototype.send=function(raw){
    if(typeof raw==='string'&&raw.includes('"op":"portraitHD"')){
     const m=Object.values(JSON.parse(raw).pipe)[0].p.data;
     if(m.op==='get'){hdTest.requests++;hdTest.versions.push(m.version);}
     if(m.op==='frame'){
      hdTest.packets++;hdTest.max=Math.max(hdTest.max,raw.length);
      hdTest.bytes+=atob(m.data).length;
      if(!m.n){hdTest.expected=m.total;hdTest.transfers=(hdTest.transfers||0)+1;}
      if(hdTest.corrupt&&m.n===1)return send.call(this,raw.replace('"n":1,','"n":8,'));
     }
    }
    return send.call(this,raw);
   };
  });
  p.setDefaultTimeout(36000);await p.addInitScript(guest,mobile);
  await p.addInitScript(()=>localStorage.setItem('frameroom.calls.setup.1.done','1'));await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');await q(p,'.my-face .online').waitFor();
  await friends(p);return p;
 };
 const request=async(p,to)=>{
  await act(p,'addfriend');await p.fill('#newName',await to.textContent('#codeText'));await modal(p,'saveName');
 };
 const verify=async(p,sender)=>{
  await filter(p,'sent');await act(p,'approveFriend');
  const code=(await sender.textContent('#codeText')).replace(/[\s-]/g,'').slice(-8).toUpperCase();
  assert((await q(p,'#dialog .verifyFriend30').innerText()).includes(code),'Wrong code suffix');
 };

 try{
  const [pc,phone]=await Promise.all([setup(false,'Мира'),setup(true,'Саша')]);
  pc.setDefaultTimeout(10000);phone.setDefaultTimeout(10000);
  await request(phone,pc);await verify(pc,phone);await confirmFriend(pc);
  await filter(pc);await filter(phone);await q(pc,'.friend-row .status.online').waitFor();
  const owner=()=>q(pc,'#app [data-do=profile][data-val="0"]:visible').click();
  const control=id=>q(pc,'#dialog [data-id="A01.'+id+'"]');
  const commit=async()=>{await control('commit').click();await q(pc,'#dialog[open]').waitFor({state:'hidden'});};
  const open=async()=>{await owner();await modal(pc,'avatarStudio');await control('commit').waitFor();};
  const examples=process.env.STUDIO_EXAMPLES;
  assert(examples,'Specify the design kit GIF folder with STUDIO_EXAMPLES');

  const incoming='.friend-row .loop30 .portraitHD30';
  const stats=p=>p.evaluate(()=>hdTest);
  const inspect=async(p,selector)=>{
   const hd=q(p,selector);
   await hd.waitFor({timeout:16000});
   const result=await hd.evaluate(async (el,selector)=>{
    const frames=new Set(),root=el.getRootNode();
    for(let n=0;n<20;n++){
     await new Promise(resolve=>setTimeout(resolve,60));
     if(!el?.isConnected)el=root.querySelector(selector);
     if(el)frames.add(el.toDataURL('image/png'));
    }
    if(!el)throw Error('HD disappeared from the current tile');
    return {side:el.width,distinct:frames.size,visible:getComputedStyle(el).visibility,compact:getComputedStyle(el.parentElement.querySelector('img')).visibility};
   },selector);
   assert(result.distinct>=6&&result.side>=128&&result.visible==='visible'&&result.compact==='hidden',JSON.stringify(result));
   return result;
  };
  phase='PC sends';
  await open();await control('editorPhoto').click();
  await q(pc,'#file-photo').setInputFiles(path.join(examples,'Fox.gif'));
  await q(pc,'#avatarStatus3').waitFor({state:'hidden'});await control('apply').click();
  await q(pc,'#dialog .friendMessage .loop30 img').waitFor();await commit();
  await q(phone,'.friend-row .loop30 img').waitFor();
  const debug=async p=>p.evaluate(()=>({stats:hdTest,events:window.hdEvents,direct:hdPort.peers().length,source:hdPort.current().motion?.length,
   paths:fixture.pcs.filter(x=>x.connectionState==='connected').map(x=>{
    const ice=x.sctp?.transport?.iceTransport,pair=ice?.getSelectedCandidatePair?.();return [x.connectionState,pair?.local?.type,pair?.remote?.type];
   }),strips:[...document.getElementById('frameLumo').shadowRoot.querySelectorAll('.loop30')].map(t=>[t.dataset.portrait,t.className,t.clientWidth,t.querySelector('canvas')?.className]),hidden:document.hidden}));
  try{console.log('PASS Windows → Android',await inspect(phone,incoming));}
  catch(e){console.log('DEBUG',await debug(pc),await debug(phone));throw e;}
  const sent=await stats(pc);
  assert.equal(sent.bytes,sent.expected);assert(sent.max<16384&&sent.packets>1&&sent.transfers===1);
  console.log('PASS direct packets',sent);
  await act(phone,'profile','.friend-row');
  const large=await inspect(phone,'#dialog .av .portraitHD30');
  assert(large.side>=256);
  console.log('PASS full profile',large);
  if(out){
   // Use actual receiver pixels and their best matching frame from the
   // compact strip. Only this generated geometric test pattern is exported.
   const sample=await q(phone,'#dialog .av .portraitHD30').evaluate(c=>{
    const img=c.parentElement.querySelector('img'),w=img.naturalHeight;
    const t=document.createElement('canvas');t.width=t.height=w;
    const g=t.getContext('2d',{willReadFrequently:true});
    const pixels=()=>g.getImageData(0,0,w,w).data;
    g.drawImage(c,0,0,w,w);
    const target=pixels();let best=Infinity,raw;
    for(let i=0;i<img.naturalWidth/w;i++){
     g.drawImage(img,i*w,0,w,w,0,0,w,w);
     const data=pixels();let error=0;
     for(let n=0;n<data.length;n++)error+=(data[n]-target[n])**2;
     if(error<best){best=error;raw=t.toDataURL();}
    }
    return {raw,hd:c.toDataURL(),w,side:c.width};
   });
   const preview=await browser.newPage({viewport:{width:734,height:478}});
   await preview.route('**/*',r=>r.abort());
   await preview.setContent(`<!doctype html><meta charset="UTF-8">
    <style>*{box-sizing:border-box}body{background:#161628;color:#f5f4ff;font:16px 'Segoe UI',sans-serif;padding:27px 36px;margin:0}
    header{font-size:24px;font-weight:650;margin:0 0 22px}header span{float:right;font-size:14px;color:#bdbad8;padding-top:10px;font-weight:450}
    div{display:flex;gap:20px}section{flex:1;background:#24243b;border-radius:19px;border:1px solid #3b3b57;padding:20px 16px;text-align:center}
    img{display:block;width:246px;height:246px;border-radius:50%;margin:0 auto 14px}b{font-size:17px}section:last-child b{color:#c0abff}
    footer{margin-top:18px;color:#bbb9d2;text-align:center;font-size:14px}</style>
    <header>FrameRoom · Аватарка друга<span>Windows → Android</span></header>
    <div><section><img src="${sample.raw}"><b>Компактная · ${sample.w} × ${sample.w}</b></section>
    <section><img src="${sample.hd}"><b>Через P2P · ${sample.side} × ${sample.side}</b></section></div>
    <footer>Кадр тестовой анимации на принимающем устройстве · 32 кадра за 2,56 с</footer>`);
   await preview.screenshot({path:path.join(out,'HDCompare.png')});await preview.close();
  }
  await shot(phone,'HDProfileAndroid','allow');
  await close(phone);
  await phone.emulateMedia({reducedMotion:'reduce'});
  await q(phone,incoming).waitFor({state:'detached'});
  await phone.emulateMedia({reducedMotion:'no-preference'});
  await q(phone,incoming).waitFor();
  assert.equal((await stats(pc)).bytes,sent.bytes);
  console.log('PASS reduced motion and immediate reuse');
  const cached=p=>p.evaluate(async()=>{
   const entries=[];
   for(const {name} of await indexedDB.databases()){
    if(!['screen-friends-4','frameroom-conversations'].includes(name))continue;
    const db=await new Promise(ok=>{const r=indexedDB.open(name);r.onsuccess=()=>ok(r.result);});
    const store=name==='screen-friends-4'?'identity':'records';
    if(db.objectStoreNames.contains(store)){
     await new Promise((ok,no)=>{
      const tx=db.transaction(store);tx.oncomplete=ok;tx.onabort=no;
      const q=tx.objectStore(store).openCursor();
      q.onsuccess=()=>{
       const c=q.result;if(!c)return;
       if(/avatar-studio-v1\/direct-v1\/\d+$/.test(c.key)){
        entries.push([c.value.iv?.length,c.value.data?.byteLength,Object.keys(c.value).length]);
       }
       c.continue();
      };
     });
    }
    db.close();
   }
   return entries;
  });
  assert.deepEqual(await cached(phone),[[12,sent.bytes+16,2]]);
  phase='reload';
  await phone.reload();await q(phone,'.my-face').waitFor({state:'attached'});
  await friends(phone);
  await q(phone,incoming).waitFor({timeout:30000});
  assert.equal((await stats(phone)).requests,0);assert.equal((await stats(pc)).bytes,sent.bytes);
  console.log('PASS encrypted disk cache after restart, no new request');
  // The compact greeting may be restored over Mesh before the two
  // authenticated WebRTC links have come back after a WebView reload.
  phase='direct path after reload';
  await Promise.all([pc,phone].map(p=>p.waitForFunction(()=>hdPort.peers().length===1,null,{timeout:40000})));
  phase='Android sends';
  await act(phone,'navigate','#app .navlist','account');await act(phone,'profile','.phProfile');
  const mobile=id=>q(phone,'#dialog [data-id="A01.'+id+'"]');
  await mobile('avatar').click();await mobile('editorPhoto').click();
  await q(phone,'#file-photo').setInputFiles(path.join(examples,'Fox.gif'));
  await q(phone,'#avatarStatus3').waitFor({state:'hidden'});await mobile('apply').click();
  await q(phone,'#dialog .friendMessage .loop30 img').waitFor();
  await mobile('commit').click();await q(phone,'#dialog[open]').waitFor({state:'hidden'});
  await friends(pc);
  try{console.log('PASS Android → Windows',await inspect(pc,incoming));}
  catch(e){console.log('DEBUG',await debug(pc),await debug(phone));throw e;}
  assert.equal((await stats(phone)).transfers,1);
  await friends(phone);
  for(const p of [pc,phone])await act(p,'dm','.friend-row');
  await act(phone,'join','.topbar');await modal(pc,'accept');
  await phone.waitForTimeout(1500);
  for(const p of [phone,pc]){
   const call=await inspect(p,':is(.peerBody,.phVideo) .portraitHD30');
   assert(call.side>=256);
   console.log('PASS HD in call',p===pc?'Windows':'Android',call);
   await shot(p,p===pc?'HDCallWindows':'HDCallAndroid','allow');
  }
  await act(phone,'leave','.phActions');await modal(phone,'mediaHang');
  await friends(pc);await friends(phone);
  await q(phone,incoming).waitFor();
  phase='revoke';
  await open();await control('broadcast').click();await commit();
  await q(phone,'.friend-row .loop30').waitFor({state:'detached'});
  await phone.waitForTimeout(350);
  assert.deepEqual(await cached(phone),[]);
  assert.equal((await stats(pc)).bytes,sent.bytes);
  console.log('PASS consent revoked, playback removed and cache cleared');
  phase='corrupt';
  await pc.evaluate(()=>hdTest.corrupt=true);
  await open();await control('broadcast').click();await q(pc,'#dialog .friendMessage .loop30 img').waitFor();await commit();
  await q(phone,'.friend-row .loop30 img').waitFor();
  await pc.waitForFunction(()=>hdTest.transfers===2);
  await phone.waitForTimeout(1200);
  assert.deepEqual(await cached(phone),[]);
  assert.equal(await q(phone,incoming).count(),0);
  assert(await q(phone,'.friend-row .loop30 img').isVisible());
  console.log('PASS unordered transfer rejected, compact animation intact');
  phase='new avatar';
  await pc.evaluate(()=>hdTest.corrupt=false);
  await open();await control('rim.stars').click();await commit();
  console.log('PASS new composition after rejection',await inspect(phone,incoming));
  await act(phone,'profile','.friend-row');
  const decorated=await inspect(phone,'#dialog .av .portraitHD30');
  assert(decorated.side>=256);
  assert(await q(phone,'#dialog .av .portraitHD30').evaluate(el=>el.getContext('2d').getImageData(0,0,1,1).data[3]===0));
  await close(phone);
  assert.equal((await stats(pc)).transfers,3);
  assert.equal((await stats(phone)).requests,2);
  assert.deepEqual(errors,[]);
 }catch(e){console.error('Phase',phase,e.message.slice(0,380),errors.map(e=>String(e).slice(0,120)));process.exitCode=1;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
