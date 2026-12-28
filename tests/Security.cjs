// Local browser test. All storage belongs to a new ephemeral profile.
const {chromium}=require('playwright-core');
const {spawn}=require('node:child_process');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../test-output');
const host=spawn(path.join(root,'2.1.0/FrameRoom.exe'),[],{
  windowsHide:true,env:{...process.env,FR_TEST_FEED:path.join(root,'2.2.0')},stdio:['ignore','pipe','ignore']
});
async function run(){
  const url=await new Promise((ok,no)=>{
    host.stdout.once('data',x=>ok(String(x).trim()));
    host.once('exit',()=>no(new Error('Host closed')));
  });
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--mute-audio']});
  try{
    const page=await browser.newPage({viewport:{width:1120,height:810}});
    page.setDefaultTimeout(8500);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('https://**/*',r=>r.abort());
    // This fixture drives the classic settings panel, as in openClients(false).
    // The Lumo account and PIN flows are covered by AccountLogin and LumoBackup.
    await page.route('**/stream/lumo-v3.js*',r=>r.fulfill({contentType:'text/javascript',body:''}));
    await page.routeWebSocket('wss://**/*',s=>s.close());
    const click=id=>page.click('#'+id);
    const fill=(id,text)=>page.fill('#'+id,text);
    const wait=s=>page.waitForSelector(s);
    const visible=id=>page.locator('#'+id).isVisible();
    await page.goto(url);await click('tabPeople');
    await fill('nick','Проверка');await click('createUser');await wait('#meName:has-text("Проверка")');
    const code=await page.textContent('#codeText');
    assert.equal(code.length,35);
    await click('tabCast');
    assert.equal(await page.locator('#target option[value=link]').count(),0);
    await click('safeBtn');
    assert.equal(await page.isChecked('#privateOnly'),true);
    assert.equal(await page.locator('#askFirst').count(),0);
    assert.equal(await page.isChecked('#relayOnly'),false);
    await click('privateOnly');assert.equal(await page.locator('#target option[value=link]').count(),1);
    await click('privateOnly');assert.equal(await page.locator('#target option[value=link]').count(),0);
    await click('pinEdit');
    const pin='194073';
    await fill('pinNew',pin);await fill('pinRepeat',pin);await click('pinSave');
    await wait('#lockNow');
    await click('lockNow');await wait('#pinOld');
    assert.equal(await visible('lockNow'),false);
    assert.equal(await page.textContent('#meName'),'Гость');
    const locked=await page.evaluate(async()=>{
      const db=await new Promise(ok=>{const req=indexedDB.open('screen-friends-4');req.onsuccess=()=>ok(req.result);});
      const item=await new Promise(ok=>{const req=db.transaction('identity').objectStore('identity').get('self');req.onsuccess=()=>ok(req.result);});
      db.close();
      return item.storageKey==='locked'&&item.pinSalt.length===16&&!!item.data&&!item.key.extractable;
    });
    assert.equal(locked,true);
    await fill('pinOld','189321');await click('pinSave');await wait('#pinError:not(:empty)');
    assert.equal(await page.textContent('#meName'),'Гость');
    await fill('pinOld',pin);await click('pinSave');await wait('#meName:has-text("Проверка")');
    await click('tabPeople');assert.equal(await page.textContent('#codeText'),code);
    await click('safeBtn');await click('pinEdit');await fill('pinOld',pin);
    await fill('pinNew','718234');await fill('pinRepeat','718234');await click('pinSave');
    await page.waitForSelector('#pinBox',{state:'hidden'});
    await page.reload();await wait('#pinOld');await fill('pinOld','718234');await click('pinSave');
    await wait('#meName:has-text("Проверка")');await click('safeBtn');await click('pinEdit');
    await fill('pinOld','718234');await click('pinRemove');
    await page.waitForSelector('#pinBox',{state:'hidden'});
    await page.reload();await wait('#meName:has-text("Проверка")');
    assert.equal(await visible('pinBox'),false);
    assert.deepEqual(errors,[]);
    console.log('Private mode, PIN protection, unlock, change, removal and profile continuity OK');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.message.replace(/http\S+/g,'[local]'));process.exitCode=1;}).finally(()=>host.kill());
