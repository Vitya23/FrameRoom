'use strict';
// The actual embedded compact window, with only its WebView2 bridge simulated.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {openClients}=require('./ClientHarness.cjs');
const read=file=>fs.readFileSync(path.join(__dirname,'..',file));
async function run(){
 const {browser,server}=await openClients();
 try{
  const p=await browser.newPage({viewport:{width:428,height:106},serviceWorkers:'block'});
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));await p.route('**/*',r=>r.abort());
  const html=read('src/DesktopPanel.html').toString().replaceAll('__PANEL_NONCE__','Zml4dHVyZQ==')
   .replace('__MANROPE__',read('app/stream/assets/Manrope.ttf').toString('base64'))
   .replace('__CARD_STYLE__',()=>read('app/lumo/noticeCards.css').toString())
   .replace('__CARD_MARKUP__',()=>read('app/lumo/noticeCards.js').toString());
  await p.evaluate(()=>{
   const events=new EventTarget();
   window.trace=[];events.postMessage=m=>trace.push(m);
   window.chrome.webview=events;
   window.paint=model=>events.dispatchEvent(new MessageEvent('message',{data:model}));
  });
  await p.setContent(html);await p.evaluate(()=>document.fonts.ready);
  assert.deepEqual(errors,[]);
  const state={revision:'abc',source:'Экран 1 · '+('Очень длинное название окна ').repeat(7),shareDetail:'1920 × 1080 · 60 кадров/с',
   title:'Разговор',micLabel:'Микрофон включён',mic:true,ears:true,mixer:true,still:true};
  for(const compact of [false,true]){
   await p.setViewportSize({width:428,height:compact?216:106});
   await p.evaluate(m=>paint(m),{compact,share:true,state});
   const hide=p.locator('#share [data-cmd="hideShare"]');
   assert(await hide.isVisible());assert(await p.locator('#stop').isVisible());
   assert.equal(await p.locator('#conversation').isVisible(),compact);
   assert(await p.evaluate(()=>[...document.querySelectorAll('button')].every(el=>{
    const r=el.getBoundingClientRect();
    return !r.height||r.right<=innerWidth+.5&&r.bottom<=innerHeight+.5&&r.x>=0&&r.y>=0;
   })),'The compact controls must not be clipped');
   if(process.env.FR_UI_SHOTS)await p.screenshot({path:path.join(process.env.FR_UI_SHOTS,compact?'share-call.png':'share.png')});
   await hide.click();await p.evaluate(m=>paint(m),{compact,share:false,state});
   assert(!await hide.isVisible());assert.equal(await p.locator('#conversation').isVisible(),compact);
   await p.evaluate(m=>paint(m),{compact,share:true,state:{...state,paused:true}});
   assert(await hide.isVisible());assert.match(await p.locator('#sourceTitle').innerText(),/Пауза/);
  }
  assert.deepEqual(await p.evaluate(()=>trace),['ready','abc:hideShare','abc:hideShare']);
  assert.deepEqual(errors,[]);
  console.log('PASS hide and restore the share bar, with and without call, no stop or pause command');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
