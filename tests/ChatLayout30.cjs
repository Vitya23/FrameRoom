'use strict';
// Two disposable clients. Only vary the timestamp at message creation, before
// encryption. Delivery, local persistence, layout and focus events are real.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
const out=process.env.FR_UI_SHOTS;
const q=(p,s)=>p.locator('#frameLumo '+s).first();
const act=(p,k,scope='',val='')=>q(p,scope+' [data-do="'+k+'"]'+(val?'[data-val="'+val+'"]':'')+':visible').click();
const modal=(p,k)=>act(p,k,'#dialog[open]');
const nav=(p,v)=>act(p,'navigate','.navlist',v);
async function run(){
 const {browser,server,participant,errors}=await openClients();
 const failures=[];
 const check=(ok,what)=>{if(!ok)failures.push(what);};
 const setup=async(mobile,name)=>{
  const web=mobile?process.env.FR_FULL_WEB:process.env.FR_DESKTOP_WEB;
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?web:undefined});
  p.setDefaultTimeout(10000);
  const src=fs.readFileSync(path.join(web,'stream','lumo-v3.js'),'utf8');
  const post='at:Date.now(),author:self(),text:clean(text,3000)';
  assert.equal(src.split(post).length,2);
  await p.route('**/stream/lumo-v3.js*',route=>route.fulfill({contentType:'text/javascript',
   body:src.replace(post,'at:fixture.sentAt||Date.now(),author:self(),text:clean(text,3000)')}));
  await p.addInitScript(guest,mobile);await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');await q(p,'.my-face .online').waitFor();
  if(mobile)await nav(p,'account');
  await act(p,'settings');await modal(p,'soundSettings');
  const input=q(p,'#voiceThreshold');
  if(!await input.isVisible())await q(p,'#voiceAutomatic30').click();
  for(const n of [1,35,50,100,90]){
   const [x,goal]=await input.evaluate((el,n)=>{
    el.value=n;el.dispatchEvent(new Event('input',{bubbles:true}));
    const probe=document.createElement('span');
    probe.style.cssText='position:absolute;height:1px;left:var(--gate);width:1px';
    el.parentElement.append(probe);
    const x=probe.getBoundingClientRect().x-el.getBoundingClientRect().x;
    probe.remove();
    return [x,8+(el.getBoundingClientRect().width-16)*n/100];
   },n);
   check(Math.abs(x-goal)<1,name+' threshold '+n+' '+x+' / '+goal);
  }
  if(out)await q(p,'.manualGate30').screenshot({path:path.join(out,'gate-'+(mobile?'android':'pc')+'.png')});
  await p.keyboard.press('Escape');
  if(await q(p,'#dialog[open]').isVisible())await p.keyboard.press('Escape');
  await nav(p,'friends');return p;
 };
 try{
  const pc=await setup(false,'ПК'),phone=await setup(true,'Телефон');
  await act(phone,'addfriend');await phone.fill('#newName',await pc.textContent('#codeText'));await modal(phone,'saveName');
  await act(pc,'filter','','sent');await act(pc,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(pc);
  for(const p of [pc,phone]){
   await act(p,'filter','','all');await q(p,'.friend-row .status.online').waitFor();await act(p,'dm','.friend-row');
   await q(p,'#compose').waitFor();
  }
  const yesterday=new Date();yesterday.setDate(yesterday.getDate()-2);yesterday.setHours(16,36,0,0);
  const next=new Date(yesterday);next.setDate(next.getDate()+1);next.setHours(2,21,0,0);
  const send=async(text,time)=>{
   await pc.evaluate(t=>fixture.sentAt=t,time);
   await pc.fill('#compose',text);await pc.press('#compose','Enter');
   await q(phone,'.history article:has-text("'+text+'")').waitFor();
  };
  await send('Начало',+yesterday);
  for(let i=0;i<23;i++)await send('Текст '+(i+100),+next+i*1000);
  await phone.waitForTimeout(650);
  await send('Задержка',+yesterday+6240000);
  await send('Совпадение',+yesterday+6240000);
  await send('Продолжение',+next+40000);
  const inspect=async p=>q(p,'.history').evaluate(node=>({
   days:[...node.querySelectorAll('.date-row')].map(d=>d.innerText),
   ids:[...node.querySelectorAll('article')].map(d=>Number(d.dataset.msg)),
   times:[...node.querySelectorAll('article time')].slice(0,4).map(e=>e.firstChild.nodeValue)
  }));
  for(const p of [phone,pc]){
   const {days,ids,times}=await inspect(p);
   console.log(p===pc?'PC':'Android',days,ids.slice(0,4),times);
   check(days.length===2&&days[0]!==days[1]&&ids.join()=== [0,24,25,...Array.from({length:23},(_,i)=>i+1),26].join()&&
    times.join()==='16:36,18:20,18:20,02:21','chronology '+(p===pc?'pc':'android'));
  }
  await q(pc,'#m-24').hover();await act(pc,'reply','#m-24');
  await send('Ответ на позднее',+next+41000);
  assert.match(await q(phone,'#m-27 .quote').innerText(),/Задержка/);
  await phone.waitForTimeout(850);
  const history=q(phone,'.history'),compose=q(phone,'#compose'),jump=q(phone,'[data-do=latest30]');
  const resize=async height=>{await phone.setViewportSize({width:390,height});await phone.waitForTimeout(95);};
  const gap=()=>history.evaluate(h=>h.scrollHeight-h.clientHeight-h.scrollTop);
  const focused=()=>compose.evaluate(e=>e.getRootNode().activeElement===e);
  // Insert a late historical row above the viewport, then expand older media.
  await history.evaluate(h=>h.scrollTop=530);
  await q(phone,'.readingDay30 span.visible').waitFor();
  const anchor=()=>history.evaluate(h=>{
   const y=h.getBoundingClientRect().top;
   const row=[...h.querySelectorAll('article')].find(a=>a.getBoundingClientRect().bottom>y+1);
   return [row.dataset.msg,Math.round(row.getBoundingClientRect().top-y)];
  });
  const before=await anchor();
  const held=async why=>{
   const [id,offset]=await anchor();
   assert.equal(id,before[0],why);
   assert(Math.abs(offset-before[1])<=1,why+' ('+offset+' / '+before[1]+')'); // fractional line heights, integer scrollTop
  };
  await history.evaluate(h=>{fixture.beforeLate=h.querySelector('#m-3');});
  await send('Поздний текст того же дня',+next+500);
  assert(await history.evaluate(h=>fixture.beforeLate===h.querySelector('#m-3')),'rebuilt entire thread for a late text');
  await held('late text of same day');
  const sorted=await inspect(phone);
  assert.deepEqual(sorted.ids.slice(3,6),[1,28,2]);assert.equal(sorted.days.length,2);
  assert(await history.evaluate(h=>h.querySelectorAll('.unread30').length<=1));
  await send('Фотография из истории',+yesterday-60000);await phone.waitForTimeout(800);
  await held('earlier insertion moved visible message');
  await history.evaluate(h=>h.querySelector('article').style.minHeight='330px');
  await phone.waitForTimeout(160);await held('media height moved visible message');
  await send('Внизу новое сообщение',+next+100000);await phone.waitForTimeout(700);
  await held('new arrival moved reading position');
  await q(phone,'.jumpCount30:not([hidden])').waitFor();
  assert(Number(await q(phone,'.jumpCount30').innerText())>0);
  await history.evaluate(h=>h.scrollTop+=60);await q(phone,'.readingDay30 span.visible').waitFor();
  if(out){await phone.waitForTimeout(200);await phone.screenshot({path:path.join(out,'floating-date.png')});}
  await history.evaluate(h=>h.scrollTop=h.scrollHeight-10);
  await compose.tap();await compose.fill('Черновик');
  for(const h of [745,600,472,439,530,844,468]){
   await resize(h);
   // Measure all three invariants within the same layout frame. The
   // composer can be remounted between independent Playwright calls.
   const state=await history.evaluate(node=>{
    const panel=node.parentElement,button=panel.querySelector('[data-do=latest30]'),field=panel.querySelector('#compose');
    return {gap:node.scrollHeight-node.clientHeight-node.scrollTop,jump:!!button.getClientRects().length,
     focus:!!field&&field.getRootNode().activeElement===field,draft:field?.value==='Черновик'};
   });
   check(Math.abs(state.gap)<2&&!state.jump&&state.focus&&state.draft,'IME '+h+' '+JSON.stringify(state));
  }
  await history.evaluate(h=>h.scrollTop=220);await jump.waitFor();await resize(844);await resize(456);
  check(Math.abs(await history.evaluate(h=>h.scrollTop)-220)<3,'reading position');
  await jump.tap();await phone.waitForTimeout(240);
  console.log('After tap, focus / distance to end',await focused(),await gap());
  check(await focused()&&await gap()<2&&!await jump.isVisible(),'return with keyboard and focus');
  assert.equal(await compose.inputValue(),'Черновик');
  if(out)await phone.screenshot({path:path.join(out,'keyboard.png')});
  // Exercise a grouped channel too. The last arrival belongs to yesterday.
  await resize(844);await act(pc,'newgroup');await pc.fill('#newName','Хронология');await modal(pc,'saveName');
  await act(pc,'more','.chatHead');await act(pc,'addMembers','#popup');await modal(pc,'select');await modal(pc,'saveMembers');
  await act(phone,'list30');await nav(phone,'channels');
  await act(phone,'room','.group-indent');await compose.waitFor();
  await send('Первая запись',+yesterday);
  await send('Новый день',+next);
  await send('Поздняя запись',+yesterday+6240000);
  if(out){
   const clip=await history.evaluate(h=>{
    const top=h.querySelector('.date-row').getBoundingClientRect().top;
    const end=h.querySelector('.inside').lastElementChild.getBoundingClientRect().bottom;
    return {x:0,y:Math.floor(top),width:innerWidth,height:Math.ceil(end-top)+5};
   });
   await phone.screenshot({path:path.join(out,'group-dates.png'),clip});
  }
  for(const p of [phone,pc]){
   const {days,ids,times}=await inspect(p);
   assert.equal(days.length,2);assert.deepEqual(ids,[0,2,1]);assert.deepEqual(times,['16:36','18:20','02:21']);
  }
  await q(pc,'#m-2').hover();await act(pc,'reply','#m-2');
  await send('Цитирую',+next+60000);assert.match(await q(phone,'#m-3 .quote').innerText(),/Поздняя запись/);
  await act(pc,'findText','.chatHead');await pc.fill('#query','запись');
  assert.match(await q(pc,'#results [data-do=jumpMessage]').innerText(),/Поздняя запись/);
  await modal(pc,'jumpMessage');
  await q(pc,'#m-2.flash').waitFor();
  if(out)await q(pc,'.history .inside').screenshot({path:path.join(out,'reply-focus.png')});
  await act(phone,'smile','.composer');await q(phone,'#dialog.frEmoji30 .emojiPages30').waitFor();
  await q(phone,'[data-id="C03.em0"]').tap();assert.match(await compose.inputValue(),/👍/);
  assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
  console.log('PASS desktop + Android direct and channel, manual range, late and equal timestamps, reply targeting, IME resizing, history reading and tap focus');
 }finally{if(failures.length)console.error('Failures:',failures.join(' | '));await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
