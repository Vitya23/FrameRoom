'use strict';
// Three isolated local profiles. Discovery and the clipboard are synthetic.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {openClients}=require('./ClientHarness.cjs');
// Optional integration with Fixtures.ps1. The version numbers are fixture
// labels, never the user's installed copy. One session stream plus update POSTs.
async function signedFixture(){
 const path=require('node:path'),root=path.resolve(__dirname,'../test-output');
 const dir=fs.mkdtempSync(path.join(root,'call-update-')),feed=path.join(dir,'feed');
 fs.mkdirSync(feed);
 for(const name of ['latest.json','FrameRoom.exe','FrameRoom.exe.sig'])
  fs.copyFileSync(path.join(root,'2.2.0',name),path.join(feed,name));
 const exe=path.join(dir,'FrameRoom.exe'),old=fs.readFileSync(path.join(root,'2.1.0/FrameRoom.exe'));
 const expected=fs.readFileSync(path.join(feed,'FrameRoom.exe'));
 fs.writeFileSync(exe,old);
 const host=require('node:child_process').spawn(exe,[],{windowsHide:true,env:{...process.env,FR_TEST_FEED:feed}});
 host.stderr.on('data',chunk=>console.error('Test host:',chunk.toString().split('\n')[0].slice(0,130)));
 const base=await new Promise((resolve,reject)=>{
  host.once('error',reject);host.once('exit',()=>reject(Error('TEST host exited')));
  host.stdout.once('data',data=>resolve(new URL(data.toString().trim())));
 });
 assert.equal(base.hostname,'127.0.0.1');assert.equal(base.protocol,'http:');
 // Match the single live desktop window required by PanelHost.Idle().
 // Do not open /hotkeys or ask the native host to start any device.
 const session=new AbortController();
 const events=await fetch(new URL('session',base),{signal:session.signal,redirect:'error'});
 assert.match(events.headers.get('content-type'),/event-stream/);
 const consume=events.body.pipeTo(new WritableStream({write(){}})).catch(()=>{});
 return {
  verify:changed=>assert(fs.readFileSync(exe).equals(changed?expected:old)),
  close:()=>{session.abort();if(host.exitCode===null)host.kill();return consume;},
  async forward(route,op,version){
   const headers={'X-Update':'1',Origin:base.origin};
   if(version)headers['X-Version']=version;
   try{
    const res=await fetch(new URL(op,base),{method:'POST',headers,redirect:'error',signal:AbortSignal.timeout(15000)});
    const json=await res.json();
    console.log('TEST',op,json.error||json.restarting||json.prepared||json.current);
    await route.fulfill({json});
   }catch(e){console.error('TEST',op,e.cause?.code||e.name,host.exitCode);await route.abort();}
  }
 };
}
async function run(){
 const {browser,server,participant,errors}=await openClients(),out=process.env.FR_LUMO_OUT;
 if(out)fs.mkdirSync(out,{recursive:true});
 let phase='profiles',native;
 const loc=(p,q)=>p.locator('#frameLumo '+q);
 const click=(p,q)=>loc(p,q+':visible').first().click();
 const action=(p,a,v)=>click(p,'[data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':''));
 const visible=(p,q)=>loc(p,q).first().waitFor();
 const hidden=(p,q)=>loc(p,q).first().waitFor({state:'hidden'});
 const nav=(p,name)=>click(p,'.navlist [data-val="'+name+'"]');
 const connected=(p,n)=>p.waitForFunction(n=>fixture.pcs.filter(pc=>pc.connectionState==='connected'&&
   pc.getReceivers().some(t=>t.track.kind==='audio')).length===n,n);
 const shot=async(p,name,sel='.workspace')=>{
  if(out)await loc(p,sel).first().screenshot({path:out+'/'+name+'.png',animations:'disabled'});
 };
 async function create(name){
  const p=await participant(name);await action(p,'setup');await p.fill('#nickname',name);await action(p,'saveIdentity');
  await p.waitForFunction(()=>!!window.discovery?.name);await nav(p,'friends');return p;
 }
 async function add(a,b){
  await action(b,'addfriend');await b.fill('#newName',await a.textContent('#codeText'));await action(b,'saveName');
  await action(a,'filter','sent');await action(a,'approveFriend');await action(a,'filter','all');await action(b,'filter','all');
  await visible(b,'.friend-row .status.online');
 }
 async function groupMember(a,name){
  await action(a,'more');await action(a,'addMembers');await click(a,'#dialog [data-do=select]:has-text("'+name+'")');
  await action(a,'saveMembers');
 }
 async function toggle(a){
  await click(a,'.group-indent [data-do=channelAccess]');await action(a,'toggleAccess');await action(a,'saveAccess');
 }
 const leave=p=>click(p,'.dock [data-do=leave]');
 const channel='.group-indent .channel-item:has-text("Игровая")';
 try{
  const [a,b,c]=await Promise.all(['Алиса','Борис','Соня'].map(create));
  await add(a,b);await add(a,c);
  phase='paste image';
  await click(a,'.friend-row:has-text("Борис") [data-do=dm]');await click(b,'.friend-row [data-do=dm]');
  await action(a,'attach');
  assert.deepEqual(await loc(a,'#popup button').evaluateAll(nodes=>nodes.map(b=>b.dataset.do)),['attachPhoto','pasteShot','attachFile']);
  await a.keyboard.press('Escape');await a.fill('#compose','Снимок в сообщении');
  await a.evaluate(async()=>{
   const canvas=document.createElement('canvas');canvas.width=600;canvas.height=300;
   const ctx=canvas.getContext('2d');ctx.fillStyle='#6b4cf6';ctx.fillRect(0,0,600,300);
   const png=await new Promise(resolve=>canvas.toBlob(resolve));
   Object.defineProperty(navigator,'clipboard',{value:{read:async()=>[{types:['image/png'],getType:async()=>png}]}});
   const data=new DataTransfer();data.items.add(new File([png],'example.png',{type:'image/png'}));
   const el=document.getElementById('frameLumo').shadowRoot.getElementById('compose');
   if(el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,cancelable:true,bubbles:true})))throw Error('paste not handled');
  });
  await visible(a,'.composer .reply-preview img');assert.equal(await loc(b,'.entry').count(),0);
  assert.equal(await a.evaluate(()=>window.FrameLumoCanRestart()),false);
  await action(a,'removeFile');await action(a,'attach');await action(a,'pasteShot');
  await visible(a,'.composer .reply-preview img');await shot(a,'screenshot-draft','.composer');
  await a.press('#compose','Enter');await visible(b,'.entry:has-text("Снимок в сообщении") .picture img');
  await b.waitForFunction(()=>document.getElementById('frameLumo').shadowRoot.querySelector('.picture img')?.naturalWidth===600);
  console.log('Clipboard OK: paste, menu, preview, cancel, caption and remote image');
  phase='closed';
  for(const tab of [a,b,c])await nav(tab,'channels');
  await action(a,'newgroup');await a.fill('#newName','Друзья');await action(a,'saveName');
  await groupMember(a,'Борис');await click(a,'.group-block [data-do=newchannel]');
  await action(a,'kind','voice');await a.fill('#newName','Игровая');
  assert.equal(await loc(a,'#dialog [data-do=toggleAccess]').getAttribute('aria-checked'),'false');
  await action(a,'saveName');await action(a,'join');await visible(a,'.dock');
  await visible(b,channel+' .channel-person:has-text("Алиса")');assert.equal(await loc(c,'[data-do=joinFriend]').count(),0);
  phase='public';
  await nav(a,'channels');await toggle(a);
  await visible(c,'.channel-hub [data-do=joinFriend]');await shot(c,'open','.channel-hub');
  await click(b,channel+' [data-do=join]');await connected(b,1);
  await visible(c,'.channel-hub .channel-person:has-text("Борис")');
  await click(c,'.channel-hub [data-do=joinFriend]');await connected(c,2);await connected(a,2);
  assert.equal(await loc(c,'#compose,.dock [data-do=toggleChat]').count(),0);
  await visible(a,channel+' .channel-person:has-text("Соня")');await shot(a,'roster','.sidebar');
  await leave(c);await connected(a,1);await visible(c,'.channel-hub [data-do=joinFriend]');
  await toggle(a);await hidden(c,'[data-do=joinFriend]');
  await visible(b,'.dock');await leave(b);await click(a,'.session-strip [data-do=leave]');await connected(b,0);
  console.log('Directory OK: group-only, friends of starter, 3 seats, restricted chat, live closing');
  phase='group peers without mutual friendship';
  await nav(b,'channels');await click(b,channel+' .jump');await click(b,'.voice-lobby [data-do=join]');
  await visible(a,channel+' .channel-person:has-text("Борис")');
  await click(a,channel+' .jump');await groupMember(a,'Соня');
  await visible(c,channel+' .access-badge:has-text("Закрытый")');
  await visible(c,channel+' .channel-person:has-text("Борис")');await click(c,channel+' [data-do=join]');
  await connected(b,1);await connected(c,1);
  await click(c,'.dock [data-do=mic]');await b.waitForFunction(async()=>{
   for(const pc of fixture.pcs)if(pc.connectionState==='connected'&&await fixture.report(pc))return true;
   return false;
  });
  await leave(b);await visible(c,'.dock');await visible(a,channel+' .channel-person:has-text("Соня")');
  console.log('Group OK: non-friends joined, real Opus, host handoff');
  phase='update while in a channel';
  if(process.env.FR_CALL_HANDOFF==='1')native=await signedFixture();
  const actions=[],version=native?'2.2.0':'2.3.3';
  await c.route(/\/(check|prepare|apply|install|version|discard)$/,async route=>{
   const req=route.request(),op=new URL(req.url()).pathname.slice(1);
   actions.push([op,req.headers()['x-version'],req.postData()]);
   if(native)return native.forward(route,op,req.headers()['x-version']);
   await route.fulfill({json:op==='check'?{current:'2.3.2',available:true,latest:version}:
     op==='prepare'?{version,prepared:true}:{error:'busy'}});
  });
  await action(c,'settings');await action(c,'legacy','updatesButton');
  await c.waitForSelector('#updateDialog[open]');
  await c.waitForSelector('#installButton:enabled:visible');
  assert.match(await c.textContent('#installButton'),/после звонка/);
  await c.click('#installButton');await c.waitForSelector('#updateDialog[data-state=ready]');
  if(out)await c.locator('#updateDialog').screenshot({path:out+'/after-call.png'});
  await c.click('#updateClose');await visible(c,'.dock');
  if(native){await c.waitForTimeout(4250);native.verify(false);await visible(c,'.dock');}
  assert.deepEqual(actions.map(a=>a[0]),['check','prepare']);
  await leave(c);await hidden(a,channel+' .channel-person');
  await c.waitForFunction(()=>window.FrameLumoCanRestart());
  for(let i=0;i<55&&actions.length<3;i++)await c.waitForTimeout(100);
  assert.deepEqual(actions[2],['apply',version,null]);
  if(native){
   await c.waitForSelector('#updatesText:has-text("Обновлено")',{state:'attached',timeout:22000});
   native.verify(true);
   await c.waitForFunction(()=>!!window.discovery?.name);
   console.log('Signed TEST handoff OK: executable untouched during call, verified replacement and reload');
  }
  assert.deepEqual(errors,[]);console.log('Call update UI OK: settings, prepare, leave naturally, idle apply');
 }catch(error){console.error('Phase:',phase);throw error;}
 finally{await browser.close();server.close();native?.close();}
}
run().catch(e=>{console.error(e.stack?.slice(0,850));process.exitCode=1;});
