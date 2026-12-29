'use strict';
// Offline acceptance on freshly staged Windows and Android renderers. The
// native ports, microphone, screen and incoming contacts are synthetic.
// FR_DESKTOP_WEB and FR_FULL_WEB point to copies. STUDIO_EXAMPLES points to
// FrameRoom/examples in the design handoff. FR_LUMO_OUT stores optional proof.
// FR_PROFILE_PART accepts a comma-separated list, e.g. Windows-appearance,
// Android-settings, contacts, card, Windows-pin, Android-pin (default all).
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {guest}=require('./AndroidFull.cjs');
const {confirmFriend,listIfNeeded}=require('./StudioRoutes.cjs');
const out=process.env.FR_LUMO_OUT,examples=process.env.STUDIO_EXAMPLES;
const select=process.env.FR_PROFILE_PART||'all';
const q=(p,s)=>p.locator('#frameLumo '+s).first();
const act=(p,a,base='#app',v='')=>q(p,base+' [data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':'')+':visible').click();
const modal=(p,a,v='')=>act(p,a,'#dialog[open]',v);
const pick=(p,a)=>q(p,'#dialog [data-id="'+a+'"]:visible').click();
const hide=(p,s)=>q(p,s).waitFor({state:'hidden'});
const close=async p=>{await p.keyboard.press('Escape');await hide(p,'#dialog[open]');};
const nav=async(p,k)=>{await listIfNeeded(p);await act(p,'navigate','#app .navlist',k);};
const sizes=[[320,568],[360,800],[412,915],[844,390],[568,320],[360,440]];
const history=out&&path.join(out,'layout.json');
const log=history&&fs.existsSync(history)?JSON.parse(fs.readFileSync(history)):{},issues=[];let step='setup';
const shot=async(p,id)=>{
 await p.evaluate(()=>document.fonts.ready);await p.waitForTimeout(170);
 const result=await p.evaluate(()=>{
  const root=document.querySelector('#frameLumo')?.shadowRoot;
  const e=document.querySelector('#pinBox[open]')||root.querySelector('#dialog[open]')||root.querySelector('#app');
  const nodes=[...e.querySelectorAll('button,input,textarea,select,.doc,.sheet-content,.roomUtility')].filter(t=>t.offsetWidth&&t.offsetHeight&&!t.closest('[hidden]'));
  const bounds=t=>['x','y','width','height'].map(k=>Math.round(10*t.getBoundingClientRect()[k])/10);
  const name=t=>t.dataset.id||t.id||t.dataset.do||t.tagName;
  return {viewport:[innerWidth,innerHeight],box:bounds(e),light:!!root?.getElementById('frUI')?.classList.contains('light'),
   controls:nodes.map(t=>[name(t),...bounds(t)]),
   outside:nodes.filter(t=>{const r=t.getBoundingClientRect();return r.left<-1||r.right>innerWidth+1}).map(name),
   scroll:nodes.filter(t=>t.matches('.doc,.sheet-content,.roomUtility')&&t.scrollWidth>t.clientWidth+2).map(name)};
 });
 log[id]=result;
 if(result.outside.length||result.scroll.length)issues.push(id);
 if(out){
  fs.mkdirSync(out,{recursive:true});
  fs.writeFileSync(path.join(out,'layout.json'),JSON.stringify(log,null,1));
  await p.screenshot({path:path.join(out,id+'.png'),animations:'disabled',maskColor:'#676887',mask:[
   p.locator('#frameLumo :is(.my-code,#deviceQr,#deviceToken,#deviceDigits,#recoveryKey,#confirmKey,#restoreKey,.voice-privacy,[data-pair-code])'),
   p.locator('input[type=password]:not(:placeholder-shown)')
  ]});
 }
 console.log('SHOT',id,result.viewport.join('x'),result.light?'light':'dark',result.outside.join(','),result.scroll.join(','));
};
const resize=async(p,base)=>{
 const prior=p.viewportSize();
 for(let i=0;i<sizes.length;i++){
  const [width,height]=sizes[i];await p.setViewportSize({width,height});
  await shot(p,'A'+String(base+i*12).padStart(3,'0'));
 }
 await p.setViewportSize(prior);
};
async function settings(p,mobile,action){
 if(mobile){await nav(p,'account');await act(p,action,'.phProfile');}
 else{await act(p,'settings');if(action)await modal(p,action);}
 await q(p,'#dialog[open]').waitFor();
}
async function platform(p,mobile){
 const key=(win,android)=>mobile?android:win;
 const open=a=>settings(p,mobile,a);
 step=key('Windows settings','Android settings');
 if(mobile){await nav(p,'account');await shot(p,'A037');}
 for(const [action,selector,k] of [
  ['devices','#initialHistory30',key('W057','A044')],
  ['developer','#pathModes',key('W063','A051')],
  ['help30','[data-do=report30]',key('W066','A055')],
  ['backupHub30','[data-do=checkBackup]',key('W064','A053')],
  ['access','[data-do=accessPin]',key('W062','A048')]
 ]){
  step=action+' '+k;
  await open(action);await q(p,'#dialog '+selector).waitFor();await shot(p,k);
  if(action==='devices'){
   const history=q(p,'#initialHistory30');
   assert(await history.isChecked());await history.uncheck();assert(!await history.isChecked());
   await history.check();assert(!await q(p,'#deviceToken').isVisible());
  }else if(action==='help30'){
   await modal(p,'report30');await q(p,'#issue30').waitFor();
   await shot(p,key('W165','A-report'));
   const description='Проверка экрана <локальное описание>';
   await q(p,'#issue30').fill(description);await modal(p,'prepareReport30');
   const text=await q(p,'#localReport30').inputValue();
   assert(text.includes(description)&&text.includes(mobile?'Android':'Windows'));
   const code=await p.textContent('#codeText');assert(code&& !text.includes(code));
   await shot(p,key('W-report-preview','A-report-preview'));await modal(p,'report30');
   assert.equal(await q(p,'#issue30').inputValue(),description);
  }else if(action==='backupHub30'){
   await modal(p,'backup');await q(p,'#backupKeySafe').waitFor();
   const safe=q(p,'#backupKeySafe'),recovery=q(p,'#recoveryKey'),field=q(p,'#confirmKey');
   assert(await recovery.isHidden());assert(!await safe.isChecked());await shot(p,key('W073','A-backup'));
   await modal(p,'revealRecovery');await recovery.waitFor();
   await field.fill(await recovery.inputValue());await modal(p,'revealRecovery');
   await modal(p,'saveBackup');assert.match(await q(p,'#backupError').innerText(),/отдельно/);
   await safe.check();await field.fill('00');await modal(p,'saveBackup');assert.match(await q(p,'#backupError').innerText(),/полностью/);
  }
  if(action!=='access')await close(p);
 }
 return pinCheck(p,mobile);
}
async function pinCheck(p,mobile){
 const key=(win,android)=>mobile?android:win;
 if(!await q(p,'#dialog [data-do=accessPin]').isVisible())await settings(p,mobile,'access');
 step='A02 '+key('Windows','Android');
 await modal(p,'accessPin');const pin=String(require('node:crypto').randomInt(100000,1000000));
 await p.fill('#pinNew',pin);await p.fill('#pinRepeat',pin);await p.click('#pinSave');
 await q(p,'#dialog [data-do=accessLock]').waitFor();await shot(p,key('W068','A056'));
 await modal(p,'accessRemovePin');await p.waitForSelector('#pinRemove');assert(await p.isHidden('#pinSave'));
 if(!mobile)await shot(p,'W076');
 await p.click('#pinCancel');await modal(p,'accessPin');await p.waitForSelector('#pinOld');if(!mobile)await shot(p,'W075');
 await p.fill('#pinOld',pin);await p.click('#pinCancel');await modal(p,'accessLock');
 await p.waitForSelector('#pinBox.pinUnlock[open]');assert.equal(await p.inputValue('#pinOld'),'');
 await shot(p,key('W015','A046'));await p.fill('#pinOld',pin);await p.click('#pinSave');await q(p,'.my-face .online').waitFor();
 console.log('PASS',step,'privacy, cancelled PIN, lock, clean unlock, QR, backup confirmation and local report');
}
async function appearance(p,mobile){
 const key=(win,android)=>mobile?android:win;
 step=key('Windows customization','Android customization');
 const show=async()=>{
  if(mobile){await nav(p,'account');await act(p,'profile','.phProfile');}
  else await q(p,'#app .my-face[data-do=profile]:visible').click();
  await q(p,'#profileName30').waitFor();
 };
 const click=k=>pick(p,k);
 const capture=async id=>{await q(p,'#dialog .doc').evaluate(t=>t.scrollTop=0);await shot(p,id);};
 await settings(p,mobile,'appearance3');await click('W06.tab.themes');await capture(key('W060','A039'));
 for(const k of ['winter','pines','arcade','coast','dawn','orbit','discord','base']){
  await click('W06.skin.'+k);assert.equal(await q(p,'#dialog [data-id="W06.skin.'+k+'"]').getAttribute('aria-pressed'),'true');
 }
 await click('W06.tab.saved');await q(p,'#dialog [data-id="W06.name"]').fill('Контрольный вариант');await click('W06.keep');
 await click('W06.use');await click('W06.remove');await click('W06.cancelForget');await click('W06.remove');await click('W06.forget');
 assert(!await q(p,'#dialog [data-id="W06.use"]').isVisible());
 for(const tab of ['chat','effects','themes'])await click('W06.tab.'+tab);
 await click('W06.theme.1');await click('W06.tab.launch');
 assert.equal(await p.locator('#frameLumo #dialog .frOption').count(),6);
 await capture(key('W205','A040'));if(mobile)await resize(p,66);
 await click('W06.launch.preview');await q(p,'#frIntro').waitFor();await p.keyboard.press('Escape');await hide(p,'#frIntro');
 await click('W06.tab.themes');await click('W06.theme.0');if(!mobile)await capture('W224');
 await click('W06.tab.launch');await capture(key('W225','A138'));
 await click('W06.tab.themes');await click('W06.theme.1');await close(p);
 step=key('Windows profile','Android profile');
 await show();await capture(key('W056','A047'));
 const name=q(p,'#profileName30'),first=await name.inputValue();
 await name.fill('Временное имя');await q(p,'#dialog [data-self30=revert]').click();assert.equal(await name.inputValue(),first);
 await click('A01.avatar');await click('A01.editorPhoto');
 if(!mobile)await capture('W044');
 const file=(name,file)=>q(p,'#dialog #file-'+name).setInputFiles(path.join(examples,file+'.gif'));
 await file('photo','Fox');await hide(p,'#avatarStatus3');await click('A01.apply');
 for(const [kind,f] of [['hat','CrownLoop'],['rim','OrbitLoop'],['trim','LuckyStar']]){
  await file(kind,f);await click('A01.fullArt');await click('A01.applyFit');
 }
 await capture(key('W206','A038'));if(mobile)await resize(p,67);
 await click('A01.commit');await hide(p,'#dialog[open]');await q(p,'#app .identityFace').waitFor();
 await settings(p,mobile,'appearance3');await click('W06.tab.themes');await click('W06.theme.0');await close(p);
 await show();await click('A01.avatar');await q(p,'.wearFocus canvas[data-avatar-frame]').waitFor();
 await capture(key('W226','A139'));await close(p);
 console.log('PASS',step,'eight skins, launch preview, shelf, GIF, layers and theme independence');
}

const friends=async p=>{await nav(p,'friends');await act(p,'filter','#app','all');};
const request=async(p,to)=>{
 await act(p,'addfriend');await p.fill('#newName',await to.textContent('#codeText'));await modal(p,'saveName');
};
const clearFlash=async p=>{if(await p.locator('#dismissFlash').isVisible())await p.locator('#dismissFlash').click();};
const light=async p=>{
 await settings(p,true,'appearance3');await pick(p,'W06.tab.themes');await pick(p,'W06.theme.0');await close(p);
 await q(p,'#frUI.light').waitFor();
};
const inbox=async p=>{await act(p,'filter','#app','sent');await q(p,'.request30.pending30').waitFor();await clearFlash(p);};
const accept=async p=>{await act(p,'approveFriend');await confirmFriend(p);};
const direct=async(p,name)=>{
 await friends(p);
 const row='.friend-row:has-text("'+name+'")';
 await q(p,row+' .status.online').waitFor();await act(p,'dm',row);await q(p,'#compose').waitFor();await clearFlash(p);
};
async function withThree(make,part,fn){
 const pages=[];
 try{
  for(const [name,mobile] of [['Алексей',false],['Анна',true],['Олег',false]]){
   const p=await make(name,mobile);pages.push(p);await friends(p);
  }
  await fn(...pages);
 }catch(e){
  for(const [i,p] of pages.entries())await shot(p,part+'-error-'+i).catch(()=>{});
  throw e;
 }finally{for(const p of pages)await p.context().close();}
}
async function contacts(make){
 await withThree(make,'contacts',async(pc,phone,third)=>{
  step='F02 incoming and outgoing requests';
  await request(phone,third);await request(pc,phone);await request(third,pc);await inbox(pc);await shot(pc,'W046');await inbox(phone);
  if(!select.split(',').includes('card'))await resize(phone,68);await light(phone);await friends(phone);await inbox(phone);
  if(!select.split(',').includes('card')){await shot(phone,'A140');assert(log.A140.light);}
  await accept(phone);await direct(pc,'Анна');await direct(phone,'Алексей');
  step='W179 avatar and profile studio';
  // The default bubbles layout deliberately hides one's own avatar. The line
  // layout has an active avatar on every message, including your own.
  await settings(pc,false,'appearance3');await pick(pc,'W06.tab.chat');
  await q(pc,'#dialog [data-id="W06.style.feed"]').selectOption('line');await close(pc);
  await pc.fill('#compose','Когда созвонимся?');await act(pc,'send','.composer');
  await q(phone,'.history article:has-text("Когда созвонимся?")').waitFor();
  await q(pc,'.history article.mine .avatarBtn').click();await q(pc,'#dialog [data-id="A01.open"]').waitFor();
  await shot(pc,'W179');await pick(pc,'A01.open');await q(pc,'#profileName30').waitFor();await close(pc);
  step='A141 call history in light mode';
  await act(pc,'join','.topbar');await q(phone,'#dialog.personal-incoming[open] [data-do=decline]').waitFor();
  await modal(phone,'decline');await hide(phone,'#dialog[open]');await nav(phone,'calls');
  await q(phone,'#app :text("Отклонённый")').waitFor();await shot(phone,'A141');assert(log.A141.light);
  if(select.split(',').includes('card')){console.log('PASS W046, W179 and light call log A141');return;}
  await direct(phone,'Алексей');
  step='A132 file and A130 chat list';
  await act(pc,'attach');const [chooser]=await Promise.all([pc.waitForEvent('filechooser'),modal(pc,'attachFile')]);
  await chooser.setFiles({name:'График.txt',mimeType:'text/plain',buffer:Buffer.from('Встреча в 19:00')});
  await q(pc,'.composer .reply-preview').waitFor();await act(pc,'send','.composer');
  await q(phone,'.history .sent-file').waitFor();await shot(phone,'A132');
  await nav(phone,'chats');await shot(phone,'A130');
  step='A131 channel list';
  await act(pc,'newgroup');await pc.fill('#newName','Общая группа');await modal(pc,'saveName');await q(pc,'#compose').waitFor();
  await act(pc,'more','.chatHead');await act(pc,'addMembers','#popup');await modal(pc,'select');await modal(pc,'saveMembers');
  await nav(phone,'channels');await q(phone,'.group-indent [data-do=room]').waitFor();
  await shot(phone,'A131');await act(phone,'room','.group-indent');await q(phone,'#compose').waitFor();
  for(const p of [pc,phone]){
   step='G06 '+(p===pc?'Windows':'Android');
   await act(p,'channelAlerts',p===phone?'.roomUtility':'.chatHead');
   const mode=q(p,'#dialog [data-id="G06.mode"]'),info=q(p,'#dialog [data-zone=G06] [role=status]');
   await mode.waitFor();await mode.selectOption('mentions');await pick(p,'G06.pause1');
   assert.match(await info.innerText(),/Пауза до/);await shot(p,p===phone?'A-G06':'W113');
   await pick(p,'G06.resume');await pick(p,'G06.level.1');await pick(p,'G06.pause1');
   assert.match(await info.innerText(),/Пауза до/);await pick(p,'G06.level.0');assert.match(await info.innerText(),/приоритет/);
   await pick(p,'G06.level.1');await pick(p,'G06.resume');await pick(p,'G06.level.0');
   assert.equal(await mode.inputValue(),'mentions');await pick(p,'G06.done');await hide(p,'#dialog[open]');
  }
  for(const id of ['A130','A131','A132'])assert(log[id].light,id);
  console.log('PASS F02 responsive requests, W179 avatar to editor, light chats, file, group and G06 channel/group priority on both platforms');
 });
}

async function run(){
 const {participant,browser,server,errors}=await openClients();
 const make=async(name,mobile)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(24000);await p.addInitScript(guest,mobile);await p.reload();await act(p,'setup');
  await p.fill('#nickname',name);await modal(p,'saveIdentity');await q(p,'.my-face .online').waitFor();return p;
 };
 const parts=select.split(',');
 const wanted=k=>parts.includes('all')||parts.includes(k);
 const runPart=async(k,fn)=>{
  if(!wanted(k))return;
  step=k;
  try{await fn();}
  catch(e){console.error('FAIL',k,step,e.message.slice(0,430));process.exitCode=1;}
 };
 try{
  for(const mobile of [false,true])for(const part of ['settings','appearance',...(parts.includes('all')?[]:['pin'])]){
   const id=(mobile?'Android-':'Windows-')+part;
   await runPart(id,async()=>{
    let p;
    try{
     p=await make(mobile?'Анна':'Алексей',mobile);
     await (part==='settings'?platform:part==='pin'?pinCheck:appearance)(p,mobile);
    }catch(e){if(p)await shot(p,id+'-error').catch(()=>{});throw e;}
    finally{await p?.context().close();}
   });
  }
  await runPart('contacts',()=>contacts(make));
  if(parts.includes('card')&&!wanted('contacts'))await runPart('card',()=>contacts(make));
  assert.deepEqual(errors,[]);
  if(issues.length)console.log('REVIEW horizontal overflow',issues.join(', '));
  if(!process.exitCode)console.log('PASS',select,'screens',Object.keys(log).length);
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message.slice(0,390));process.exitCode=1});
