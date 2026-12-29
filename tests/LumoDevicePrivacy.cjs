'use strict';
// All data, camera frames and network discovery are local fixtures.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
async function run(){
 const mobileWeb=process.env.FR_MOBILE_WEB;
 assert(mobileWeb);
 const {browser,server,participant,errors}=await openClients();
 const btn=(p,a)=>p.locator('#frameLumo [data-do="'+a+'"]:visible').first().click();
 const settings=p=>p.locator('.rail-profile [data-do=settings]').click();
 const panel=async p=>{await settings(p);await btn(p,'devices');};
 const pin='523861';
 async function qr(p){
  await p.fill('#devicePin',pin);await btn(p,'pairDevice');await p.waitForSelector('#deviceQr');
 }
 async function camera(p,m){
  const data=await p.locator('#deviceQr').evaluate(c=>({
   pixels:[...c.getContext('2d').getImageData(0,0,c.width,c.height).data],w:c.width,h:c.height
  }));
  await m.evaluate(({pixels,w,h})=>{fixture.qr=new ImageData(Uint8ClampedArray.from(pixels),w,h);},data);
  await m.click('#scan');await m.waitForSelector('#scanned');
  assert(await m.evaluate(()=>fixture.cameras.length>0&&fixture.cameras.every(t=>t.readyState==='ended')));
 }
 async function confirm(p,m){
  await m.click('#pair');
  await p.waitForSelector('#deviceDigits');await m.waitForSelector('#compareCode:not(:empty)');
  assert(await p.textContent('#deviceDigits')===await m.textContent('#compareCode'));
  await btn(p,'approveDevice');
  await m.waitForSelector('#ownName:has-text("Проверка")');
 }
 let step='PIN';
 try{
  const [pc,one,two]=await Promise.all([participant('PC'),participant('one',{mobileWeb}),participant('two',{mobileWeb})]);
  await btn(pc,'setup');await pc.fill('#nickname','Проверка');await btn(pc,'saveIdentity');
  await pc.waitForFunction(()=>window.discovery?.name);
  await settings(pc);await btn(pc,'access');await btn(pc,'accessPin');
  await pc.fill('#pinNew',pin);await pc.fill('#pinRepeat',pin);await pc.click('#pinSave');
  await pc.waitForSelector('[data-do=accessLock]');await pc.click('#dialog .close-dialog');
  await panel(pc);await pc.fill('#devicePin','126548');await btn(pc,'pairDevice');
  await pc.waitForSelector('#deviceError:not(:empty)');
  assert.equal(await pc.locator('#deviceQr').count(),0);
  step='camera cancel';
  await one.click('#scan');await one.waitForFunction(()=>fixture.cameras?.length);
  await one.click('#scanSheet button');
  assert(await one.evaluate(()=>fixture.cameras.every(t=>t.readyState==='ended')));
  step='timeout';
  await qr(pc);
  await pc.evaluate(()=>{fixture.realNow=Date.now;Date.now=()=>fixture.realNow()+121000;});
  await pc.waitForSelector('#devicePin');
  await pc.evaluate(()=>{Date.now=fixture.realNow;});
  assert.equal(await pc.locator('#deviceQr').count(),0);
  step='dismiss consent';
  await qr(pc);await camera(pc,one);await one.click('#pair');
  await pc.waitForSelector('#deviceDigits');await pc.click('#dialog .close-dialog');
  await one.waitForSelector('#loginError:not(:empty)');
  assert(await one.locator('#home').isHidden());
  step='first phone';
  await panel(pc);await qr(pc);await camera(pc,one);await confirm(pc,one);
  await pc.waitForSelector('.device-online');
  const stored=await one.evaluate(async()=>{
   const db=await new Promise(r=>{const op=indexedDB.open('frameroom-mobile-v1');op.onsuccess=()=>r(op.result);});
   const item=await new Promise(r=>{const op=db.transaction('credentials').objectStore('credentials').get('pc');op.onsuccess=()=>r(op.result);});
   db.close();
   return item.key instanceof CryptoKey&&!item.key.extractable&&item.key.algorithm.name==='HMAC'&&
    Object.keys(item).sort().join(',')==='address,id,key,name'&&localStorage.length===0;
  });
  assert(stored,'Unexpected phone storage');
  step='second phone and single-use QR';
  await qr(pc);
  await two.evaluate(()=>{fixture.qr=null;});
  await one.evaluate(()=>{window.fixture.qr=null;});
  await camera(pc,two);
  await confirm(pc,two);
  await pc.waitForFunction(()=>document.getElementById('frameLumo').shadowRoot.querySelectorAll('.device-online').length===2);
  const third=await participant('third',{mobileWeb});
  const old=await two.evaluate(()=>({data:[...fixture.qr.data],w:fixture.qr.width,h:fixture.qr.height}));
  await third.evaluate(({data,w,h})=>{fixture.qr=new ImageData(Uint8ClampedArray.from(data),w,h);},old);
  await third.click('#scan');await third.waitForSelector('#scanned');await third.click('#pair');
  await third.waitForSelector('#loginError:not(:empty)');
  assert(await third.locator('#home').isHidden());
  assert.equal(await pc.locator('#deviceDigits').count(),0);
  step='forget one phone';
  await two.click('#profile');await two.click('#unlink');await two.click('#confirmUnlink');
  await two.waitForSelector('#scan');await pc.waitForFunction(()=>document.getElementById('frameLumo').shadowRoot.querySelectorAll('.device-row').length===1);
  assert(await one.locator('#home').isVisible());
  step='lock PC, then resume';
  // Observe only the presence of a trust list in the synthetic profile passed
  // to the real archive writer. Never log archive contents or recovery keys.
  await pc.addInitScript(()=>{
   let creator;
   Object.defineProperty(window,'createFrameBackup',{
    configurable:true,set:f=>{creator=f;},get:()=>params=>{
     const writer=creator(params);
     return {...writer,pack:(me,copy,...rest)=>{
      fixture.cleanArchive=!Object.hasOwn(copy,'companion');
      return writer.pack(me,copy,...rest);
     }};
    }
   });
  });
  await pc.click('#dialog .close-dialog');await settings(pc);
  await btn(pc,'access');await btn(pc,'accessLock');
  await pc.waitForSelector('#pinOld');
  await one.waitForSelector('#offline');
  assert(!await one.textContent('#ownName').then(v=>v.includes('Проверка')));
  await pc.fill('#pinOld',pin);await pc.click('#pinSave');
  await pc.waitForFunction(()=>window.discoveries&&[...window.discoveries.keys()].some(k=>k.startsWith('frd')));
  await one.evaluate(()=>FrameMobile.retry());
  await one.waitForSelector('#ownName:has-text("Проверка")');
  await panel(pc);await pc.waitForSelector('.device-online');
  step='backup excludes linked devices';
  await pc.click('#dialog .close-dialog');await settings(pc);await btn(pc,'backup');
  await pc.evaluate(()=>{
   const root=document.getElementById('frameLumo').shadowRoot;
   root.getElementById('backupKeySafe').checked=true;
   root.getElementById('confirmKey').value=root.getElementById('recoveryKey').value;
   window.showSaveFilePicker=undefined;
  });
  await pc.fill('#backupPin',pin);
  const [download]=await Promise.all([pc.waitForEvent('download'),btn(pc,'saveBackup')]);
  await download.delete();
  assert(await pc.evaluate(()=>fixture.cleanArchive));
  assert.deepEqual(errors,[]);
  console.log('Device privacy OK: PIN, camera cleanup, timeout, cancel, key storage, two phones, single use, forget, lock, resume and backup exclusion');
 }catch(e){console.error('Device privacy failed during '+step);throw e;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.stack?.slice(0,650));process.exitCode=1;});
