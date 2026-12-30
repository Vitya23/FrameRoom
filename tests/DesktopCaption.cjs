'use strict';
// Run against the bundled desktop UI. Only the isolated test page owns this bridge.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {guest}=require('./AndroidFull.cjs');
function bridge(){
 const events=new EventTarget(),post=window.chrome.webview.postMessage;
 window.frameRoomDesktop=true;
 window.frameRoomCaption=sessionStorage.mode!=='fallback';
 localStorage.setItem('frameroom-window-3',JSON.stringify({standard:sessionStorage.mode==='standard'}));
 window.buttons=[];
 window.zoom=mode=>events.dispatchEvent(new MessageEvent('message',{data:'frameroom:desk:zoom:'+mode}));
 window.chrome.webview={
  addEventListener:events.addEventListener.bind(events),removeEventListener:events.removeEventListener.bind(events),
  postMessage(raw){
   const state='frameroom:desk:state:';
   if(raw.startsWith(state))window.systemTitle=JSON.parse(raw.slice(state.length)).standard;
   else if(raw.startsWith('frameroom:desk:desk'))buttons.push(raw.split(':')[2]);
   else post(raw);
  }
 };
}
async function run(){
 const {participant,browser,server,errors}=await openClients();
 try{
  const page=await participant('Window',{hybrid:true,friends:true});
  await page.addInitScript('('+guest.toString()+')(false);('+bridge.toString()+')();');
  const bar=page.locator('#frameLumo .frTitle'),controls=bar.locator('[data-do^=desk]');
  for(const mode of ['custom','standard','fallback']){
   await page.evaluate(m=>sessionStorage.mode=m,mode);await page.reload();
   await page.waitForFunction(()=>typeof window.systemTitle==='boolean');
   assert.equal(await page.evaluate(()=>systemTitle),mode==='standard');
   assert.equal(await controls.count(),mode==='custom'?3:0);
   if(mode!=='custom')continue;
   assert.equal(await bar.count(),1);
   await page.locator('#frameLumo [data-do=setup]').first().click();
   await page.fill('#nickname','Тест окна');
   await page.locator('#frameLumo #dialog [data-do=saveIdentity]').click();
   await bar.locator('.universal').waitFor();
   assert.equal(await bar.count(),1);
   assert.equal(await controls.count(),3);
   for(const [width,height] of [[780,560],[1440,900]]){
    await page.setViewportSize({width,height});
    assert(await controls.evaluateAll(list=>list.every(b=>{
     const r=b.getBoundingClientRect();
     return r.width>0&&r.height>0&&r.x>=0&&r.right<=innerWidth&&r.y===list[0].getBoundingClientRect().y;
    })));
   }
   if(await page.evaluate(()=>CSS.supports('app-region','drag'))){
    assert.equal(await bar.evaluate(el=>getComputedStyle(el).getPropertyValue('app-region')),'drag');
    assert.equal(await controls.first().evaluate(el=>getComputedStyle(el).getPropertyValue('app-region')),'no-drag');
   }
   await page.evaluate(()=>zoom('full'));await bar.waitFor({state:'hidden'});
   await page.evaluate(()=>zoom('max'));await bar.waitFor();
   await bar.locator('[data-do=deskMax][aria-label="Восстановить размер"]').click();
   await page.evaluate(()=>zoom('normal'));
   for(const op of ['deskMin','deskMax','deskClose'])await bar.locator('[data-do='+op+']').click();
   assert.deepEqual(await page.evaluate(()=>buttons),['deskMax','deskMin','deskMax','deskClose']);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS one desktop button row, window commands, fullscreen, standard title and WebView2 fallback');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
