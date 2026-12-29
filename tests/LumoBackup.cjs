'use strict';
// Offline transfer to a fresh browser context. Neither the profile nor the
// recovery code leaves the fixture. Never print or screenshot a recovery code.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');

async function run(){
 const {browser,server,participant,profiles,errors}=await openClients();
 const el=(p,q)=>p.locator('#frameLumo '+q).first();
 const show=(p,q)=>el(p,q).waitFor();
 const click=(p,q)=>el(p,q+':visible').click();
 const act=(p,name)=>click(p,'[data-do='+name+']');
 const settings=p=>click(p,'.rail-profile [data-do=settings]');
 const online=p=>p.waitForFunction(()=>!!window.discovery?.name);
 const oldPin='642851',newPin='746209';
 const text='Переписка до переноса',bytes=Buffer.from('FrameRoom attachment before restore');
 async function setup(name){
  const p=await participant(name);
  await act(p,'setup');await p.fill('#nickname',name);await act(p,'saveIdentity');
  await online(p);await click(p,'.navlist [data-val=friends]');return p;
 }
 async function send(p,q,message){
  await p.fill('#compose',message);await p.press('#compose','Enter');
  await show(q,'.history .entry:has-text("'+message+'")');
 }
 async function codeField(p,q,code){
  // A Playwright fill error would otherwise include the value in its call log.
  try{await el(p,q).fill(code);}catch{throw Error('Could not fill '+q);}
 }
 async function download(p,q,extension){
  await p.evaluate(()=>{window.showSaveFilePicker=undefined;});
  const [file]=await Promise.all([p.waitForEvent('download'),click(p,q)]);
  assert(file.suggestedFilename().endsWith(extension));
  const chunks=[];
  for await(const chunk of await file.createReadStream())chunks.push(chunk);
  await file.delete();return Buffer.concat(chunks);
 }
 const stored=p=>p.evaluate(async()=>{
  const open=indexedDB.open('screen-friends-4');
  const db=await new Promise((ok,no)=>{open.onsuccess=()=>ok(open.result);open.onerror=()=>no(open.error);});
  const req=db.transaction('identity').objectStore('identity').get('self');
  const row=await new Promise((ok,no)=>{req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error);});
  db.close();
  return !row?'empty':row.storageKey==='locked'&&row.pinSalt?.length===16&&
   row.key instanceof CryptoKey&&!row.key.extractable?'locked':'unexpected';
 });
 async function inspect(p,buffer,code,verify=false){
  if(verify)await act(p,'checkBackup');
  else await click(p,'.welcome [data-do=restoreBackup]');
  await el(p,'#backupFile').setInputFiles({name:'profile.frbackup',mimeType:'application/octet-stream',buffer});
  await codeField(p,'#restoreKey',code);await act(p,'readBackup');
 }
 async function reject(p,buffer,code){
  await inspect(p,buffer,code);await show(p,'#backupError:not(:empty)');
  assert.equal(await stored(p),'empty');
  assert(!await el(p,'[data-do=applyBackup]').isVisible());
  await p.reload();
 }
 try{
  const [a,b]=await Promise.all(['Алиса','Борис'].map(setup));
  const id=await a.textContent('#codeText');
  assert.equal(id.length,35);
  await act(b,'addfriend');await b.fill('#newName',id);await act(b,'saveName');
  await click(a,'[data-do=filter][data-val=sent]');await act(a,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(a);
  for(const p of [a,b]){
   await click(p,'[data-do=filter][data-val=all]');await show(p,'.friend-row .status.online');
   await click(p,'.friend-row [data-do=dm]');
  }
  await send(b,a,text);
  await act(b,'attach');
  const [chooser]=await Promise.all([b.waitForEvent('filechooser'),act(b,'attachFile')]);
  await chooser.setFiles({name:'notes.txt',mimeType:'text/plain',buffer:bytes});
  await act(b,'send');await show(a,'.history .sent-file:has-text("notes.txt")');

  await settings(a);await act(a,'access');await act(a,'accessPin');
  await a.fill('#pinNew',oldPin);await a.fill('#pinRepeat',oldPin);await a.click('#pinSave');
  await show(a,'[data-do=accessLock]');await click(a,'#dialog .close-dialog');
  await settings(a);await act(a,'backup');
  await codeField(a,'#confirmKey',await el(a,'#recoveryKey').inputValue());await a.fill('#backupPin',newPin);
  await act(a,'saveBackup');await show(a,'#backupError:has-text("Сохраните ключ отдельно")');
  await el(a,'#backupKeySafe').check();await act(a,'saveBackup');await show(a,'#backupError:not(:empty)');
  const code=await el(a,'#recoveryKey').inputValue();
  assert(code.trim().length>20);
  await codeField(a,'#confirmKey',code);await a.fill('#backupPin',oldPin);
  const archive=await download(a,'[data-do=saveBackup]','.frbackup');
  assert(archive.length>bytes.length&&!archive.includes(code)&&!archive.includes(bytes)&&!archive.includes(text));
  await inspect(a,archive,code,true);await show(a,'#dialogTitle:has-text("Копия проверена")');
  assert.equal(await el(a,'[data-do=applyBackup]').count(),0);
  assert.equal(await stored(a),'locked');
  profiles.delete(await a.evaluate(()=>discovery.name));
  await a.context().close();

  const c=await participant('Новый ПК');
  const wrong=code.replace(/[a-fA-F0-9](?=[^a-fA-F0-9]*$)/,x=>x.toUpperCase()==='A'?'B':'A');
  assert(wrong!==code);
  await reject(c,archive,wrong);
  const damaged=Buffer.from(archive);damaged[Math.floor(damaged.length/2)]^=1;
  await reject(c,damaged,code);
  const attachment=Buffer.from(archive);attachment[attachment.length-1]^=1;
  await reject(c,attachment,code);
  await reject(c,archive.subarray(0,-1),code);
  await reject(c,Buffer.concat([archive,Buffer.from([1])]),code);
  await inspect(c,archive,code);await el(c,'#useProfilePin').check();await show(c,'#restorePin');
  assert.equal(await stored(c),'empty','Preview must not create a profile');
  await c.fill('#restorePin',newPin);await c.fill('#repeatPin',oldPin);await act(c,'applyBackup');
  await show(c,'#backupError:not(:empty)');assert.equal(await stored(c),'empty');
  await c.fill('#repeatPin',newPin);await act(c,'applyBackup');
  await c.waitForSelector('#pinOld');
  assert.equal(await stored(c),'locked');
  await c.fill('#pinOld',oldPin);await c.click('#pinSave');await c.waitForSelector('#pinError:not(:empty)');
  assert(!await c.evaluate(()=>!!window.discovery?.name));

  // The friend must authenticate the restored client from scratch.
  await b.reload();await online(b);
  await c.fill('#pinOld',newPin);await c.click('#pinSave');await online(c);
  assert((await c.textContent('#codeText'))===id,'Friend code changed');
  await show(c,'.my-face b:has-text("Алиса")');
  for(const p of [b,c]){
   await click(p,'.navlist [data-val=friends]');await show(p,'.friend-row .status.online');
   await click(p,'.friend-row [data-do=dm]');
  }
  await show(c,'.history .entry:has-text("'+text+'")');
  assert.deepEqual(await download(c,'.history .sent-file:has-text("notes.txt")','.txt'),bytes);
  await send(c,b,'После восстановления');await send(b,c,'На связи');
  await click(c,'.topbar [data-do=join]');await click(b,'#dialog[open] [data-do=accept]');
  for(const p of [b,c])await p.waitForFunction(()=>fixture.pcs.some(pc=>pc.connectionState==='connected'&&
   pc.getReceivers().some(r=>r.track.kind==='audio')));
  await click(c,'.dock [data-do=leave]');await click(c,'#dialog [data-do=mediaHang]');
  // A restored profile must remain portable, including new messages.
  await el(c,'.dock').waitFor({state:'hidden'});await show(c,'.profileDeck [data-do=settings]');
  await settings(c);await act(c,'backup');
  const secondKey=await el(c,'#recoveryKey').inputValue();
  assert(secondKey!==code);
  await el(c,'#backupKeySafe').check();await codeField(c,'#confirmKey',secondKey);await c.fill('#backupPin',newPin);
  const second=await download(c,'[data-do=saveBackup]','.frbackup');
  profiles.delete(await c.evaluate(()=>discovery.name));await c.context().close();
  const d=await participant('Третий ПК');
  await inspect(d,second,secondKey);await el(d,'#useProfilePin').check();await show(d,'#restorePin');
  await d.fill('#restorePin',newPin);await d.fill('#repeatPin',newPin);await act(d,'applyBackup');
  await d.waitForSelector('#pinOld');await b.reload();await online(b);
  await d.fill('#pinOld',newPin);await d.click('#pinSave');await online(d);
  assert((await d.textContent('#codeText'))===id);
  await show(d,'.history .entry:has-text("После восстановления")');
  await show(d,'.history .sent-file:has-text("notes.txt")');
  await click(b,'.navlist [data-val=friends]');await show(b,'.friend-row .status.online');
  await click(b,'.friend-row [data-do=dm]');await send(b,d,'Повторный перенос');

  // A competing creation between preview and commit must abort ALL rows.
  const conflict=await participant('Занято');
  await inspect(conflict,archive,code);await el(conflict,'#useProfilePin').check();await show(conflict,'#restorePin');
  await conflict.evaluate(async()=>{
   const db=await new Promise(resolve=>{const q=indexedDB.open('screen-friends-4');q.onsuccess=()=>resolve(q.result);});
   const tx=db.transaction('identity','readwrite');
   tx.objectStore('identity').add({sentinel:true},'self');
   await new Promise(resolve=>{tx.oncomplete=resolve;});db.close();
  });
  await conflict.fill('#restorePin',newPin);await conflict.fill('#repeatPin',newPin);await act(conflict,'applyBackup');
  await show(conflict,'#backupError:not(:empty)');
  assert(await conflict.evaluate(async()=>{
   const db=await new Promise(resolve=>{const q=indexedDB.open('screen-friends-4');q.onsuccess=()=>resolve(q.result);});
   const all=db.transaction('identity').objectStore('identity').getAll();
   const rows=await new Promise(resolve=>{all.onsuccess=()=>resolve(all.result);});db.close();
   return rows.length===1&&rows[0].sentinel;
  }));
  // The optional light export works without a source PIN, keeps friends
  // and uses an independent history on the destination.
  await settings(b);await act(b,'backup');
  assert.equal(await el(b,'#backupPin').count(),0);
  await el(b,'#backupHistory').uncheck();
  const shortKey=await el(b,'#recoveryKey').inputValue();
  await el(b,'#backupKeySafe').check();await codeField(b,'#confirmKey',shortKey);
  const light=await download(b,'[data-do=saveBackup]','.frbackup');
  profiles.delete(await b.evaluate(()=>discovery.name));await b.context().close();
  const e=await participant('Чистый ПК');
  await click(e,'.welcome [data-do=restoreBackup]');
  await el(e,'#backupFile').setInputFiles({name:'light.frbackup',mimeType:'application/octet-stream',buffer:light});
  await codeField(e,'#restoreKey',shortKey);await act(e,'readBackup');
  await show(e,'.backup-summary:has-text("Без истории")');
  assert(!await el(e,'#useProfilePin').isChecked());
  await act(e,'applyBackup');await online(e);
  await e.reload();await online(e);
  assert(!await e.locator('#pinOld').isVisible());
  await show(e,'.my-face b:has-text("Борис")');await click(e,'.navlist [data-val=friends]');
  await show(e,'.friend-row .status.online');await click(e,'.friend-row [data-do=dm]');
  assert.equal(await el(e,'.history .entry').count(),0);
  await send(e,d,'Новая история');
  assert.deepEqual(errors,[]);
  console.log('Lumo backup OK: verification, integrity, PIN, two restores, same friend, file, DM, call, conflict, light export');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
