const fs=require('node:fs'),path=require('node:path'), assert=require('node:assert/strict'),{spawn}=require('node:child_process');
const {chromium}=require('playwright-core');
const tmp=path.resolve(__dirname,'../test-output');
const d=fs.mkdtempSync(path.join(tmp,'run-'));
const feed=path.join(d,'feed');fs.cpSync(path.join(tmp,'1.0.1'),feed,{recursive:true});
const latest=path.join(feed,'latest.json'),meta=JSON.parse(fs.readFileSync(latest));
const exe=path.join(d,'FrameRoom.exe'),newExe=path.join(feed,'FrameRoom.exe');
fs.copyFileSync(path.join(tmp,'1.0.0/FrameRoom.exe'),exe);
const proc=spawn(exe,[],{windowsHide:true,env:{...process.env,FR_TEST_FEED:feed},stdio:['ignore','pipe','pipe']});
proc.stderr.resume();
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const url=await new Promise((r,j)=>{proc.stdout.once('data',d=>r(String(d).trim()));proc.once('exit',c=>j(new Error('early exit '+c)))});
 const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--mute-audio']});
 try{
 const page=await browser.newPage({viewport:{width:1160,height:870}});
 page.setDefaultTimeout(9000);
 await page.route('https://**/*',r=>r.abort());
 await page.routeWebSocket('wss://**/*',socket=>socket.close());
 page.on('pageerror',e=>console.log('Page error',e.message));
 const val=sel=>page.locator(sel).textContent(), wait=selector=>page.waitForSelector(selector);
 const click=sel=>page.click(sel);
 await page.goto(url);
 await wait('#updatesButton');
 const legacyID=await page.evaluate(async()=>{
    const db=await new Promise((ok,err)=>{const q=indexedDB.open('screen-friends-4',1);q.onsuccess=()=>ok(q.result);q.onerror=err});
    const keys=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
    const raw=await crypto.subtle.exportKey('raw',keys.publicKey);
    const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)).slice(0,16),x=>x.toString(16).padStart(2,'0')).join('');
    await new Promise((ok,err)=>{const t=db.transaction('identity','readwrite');t.objectStore('identity').add({id,key:keys.privateKey,pub:btoa(String.fromCharCode(...new Uint8Array(raw))),name:'TestPrivacy'},'self');t.oncomplete=ok;t.onabort=err;});
    db.close();
    localStorage.setItem('circle-v4-'+id,JSON.stringify({name:'TestPrivacy',contacts:{},rooms:[{name:'Старая комната',id:'b'.repeat(20),open:false}]}));return id;
 });
 await page.reload();
 await wait('#meName:has-text("TestPrivacy")');
 assert.equal(await page.evaluate(()=>[...document.querySelectorAll('#target option')].some(o=>o.textContent==='Старая комната')),true);
 const storage=async()=>page.evaluate(async()=>{
    const db=await new Promise(ok=>{const q=indexedDB.open('screen-friends-4',1);q.onsuccess=()=>ok(q.result)});
    const item=await new Promise(ok=>{const r=db.transaction('identity').objectStore('identity').get('self');r.onsuccess=()=>ok(r.result)});
    db.close();
    return {id:item.id,secure:!item.key.extractable&&!item.storageKey.extractable&&!item.name&&!!item.iv&&!!item.data&&!localStorage.getItem('circle-v4-'+item.id)};
 });
 assert.deepEqual(await storage(),{id:legacyID,secure:true});
 console.log('Encrypted migration OK');
 await wait('#updatesButton.hasUpdate');
 await wait('#flashHead:has-text("1.0.1")');
 await page.screenshot({path:path.join(d,'fr-ready.png')});
 await click('#updatesButton');
 await wait('#installButton:not([disabled])');
 await page.screenshot({path:path.join(d,'fr-update.png')});
 console.log('Automatic notification, manual dialog OK');
 // A modified file must be rejected while the installed version remains intact.
 const cleanBytes=fs.readFileSync(newExe),bad=Buffer.from(cleanBytes);
 bad[bad.length-1]^=1;
 fs.writeFileSync(newExe,bad);
 await click('#installButton');
 await wait('#updateDialog[data-state="error"]');
 assert.match(await val('#updateHint'),/подлинность/);
 fs.writeFileSync(newExe,cleanBytes);
 console.log('Altered file rejected');
 const sig=fs.readFileSync(newExe+'.sig');
 fs.writeFileSync(newExe+'.sig',Buffer.alloc(sig.length,0));
 await click('#installButton');
 await wait('#updateDialog[data-state="error"]');
 assert.match(await val('#updateHint'),/подлинность/);
 fs.writeFileSync(newExe+'.sig',sig);
 console.log('Incorrect signature rejected');
 for(const test of [{tag_name:'v1.0.0'},{tag_name:'v0.9.9'},{prerelease:true},{tag_name:'invalid'}]){
    fs.writeFileSync(latest,JSON.stringify({...meta,...test}));
    await click('#checkButton');
    await wait(test.prerelease||test.tag_name==='invalid'?'#updateDialog[data-state=error]':'#updateDialog[data-state=current]');
    assert.equal(await page.isVisible('#installButton'),false);
 }
 console.log('Same, older, prerelease and invalid releases refused');
 fs.writeFileSync(latest,JSON.stringify(meta));await click('#checkButton');await wait('#installButton:not([disabled])');
 await click('#installButton');
 await delay(2400);
 console.log('Post-install state',await val('#updateTitle'),await val('#updateHint'),await val('#updatesText'));
 await page.waitForFunction(()=>document.querySelector('#updatesText')?.textContent.includes('1.0.1'),null,{timeout:20000});
 await wait('#meName:has-text("TestPrivacy")');
 assert.deepEqual(await storage(),{id:legacyID,secure:true});
 assert.equal(fs.readFileSync(exe).equals(fs.readFileSync(newExe)),true);
 await delay(1500);
 assert.equal(fs.readdirSync(d).some(x=>x.endsWith('.previous')||x.endsWith('.new')),false);
 await click('#updatesButton');await wait('#updateDialog[data-state=current]');
 console.log('Restart OK. Version 1.0.1, encrypted profile retained, no leftover files');
 }finally{await browser.close()}
})().catch(e=>{console.log(String(e).replace(/http\S+/g,'[local]').slice(0,360));process.exitCode=1});
