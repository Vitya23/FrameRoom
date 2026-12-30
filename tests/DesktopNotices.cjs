'use strict';
// Isolated desktop UI and synthetic peers. Never request Web Notification permission.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {guest,received}=require('./AndroidFull.cjs');
const q=(p,s)=>p.locator('#frameLumo '+s).first();
const click=(p,s)=>q(p,s).click();
const act=(p,k)=>click(p,'[data-do='+k+']:visible');
function bridge(){
 localStorage.setItem('frameroom.calls.setup.1.done','1');
 const events=new EventTarget(),post=window.chrome.webview.postMessage;
 window.frameRoomCaption=window.frameRoomDesktop=true;
 window.cards=[];window.reports=[];window.testFocus=true;
 document.hasFocus=()=>testFocus;
 window.Notification=class{
  static permission='default';
  static requestPermission(){throw Error('No browser prompt for an app card');}
  constructor(){throw Error('Unexpected browser notification');}
 };
 window.hostEvent=value=>events.dispatchEvent(new MessageEvent('message',{data:'frameroom:desk:'+value}));
 window.chrome.webview={
  addEventListener:events.addEventListener.bind(events),removeEventListener:events.removeEventListener.bind(events),
  postMessage(s){
   const prefix='frameroom:desk:state:';
   if(s.startsWith(prefix))cards.push(window.desk=JSON.parse(s.slice(prefix.length)));
   else if(s.startsWith('frameroom:desk:'))reports.push(s);
   else post(s);
  }
 };
}
async function run(){
 const {participant,browser,server,errors}=await openClients();
 let step='profiles';
 async function setup(name){
  const p=await participant(name,{hybrid:true,friends:true});
  p.setDefaultTimeout(12000);
  await p.addInitScript('('+guest.toString()+')(false);('+bridge.toString()+')();');
  await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await act(p,'saveIdentity');
  await q(p,'.my-face .online').waitFor();await click(p,'.navlist [data-val=friends]');
  return p;
 }
 try{
  const [a,b]=await Promise.all(['Марина','Антон'].map(setup));
  const send=async text=>{await a.fill('#compose',text);await a.press('#compose','Enter');};
  const command=action=>b.evaluate(action=>hostEvent('action:'+desk.revision+':'+action),action);
  const visible=show=>b.evaluate(show=>hostEvent('visibility:'+(show?'shown':'hidden')),show);
  const shot=async (item,name)=>{
   if(process.env.FR_CARD_SHOTS)await item.screenshot({path:require('node:path').join(process.env.FR_CARD_SHOTS,name+'.png'),animations:'disabled'});
  };
  // Optionally replay these exact (synthetic) bridge payloads in the WinForms test.
  const model=async name=>{
   if(!process.env.FR_CARD_SHOTS)return;
   const state=await b.evaluate(()=>JSON.stringify(desk));
   assert(state.length<8170);
   require('node:fs').writeFileSync(require('node:path').join(process.env.FR_CARD_SHOTS,name+'.json'),state);
  };
  const style=(key,v)=>q(b,'#dialog [data-notice-style='+key+']').selectOption(v);
  const settings=async()=>{await click(b,'.rail-profile [data-do=settings]');await act(b,'uiSounds');};
  const pref=k=>q(b,'#dialog [data-native-pref='+k+']');
  step='friend';
  await act(a,'addfriend');await a.fill('#newName',await b.textContent('#codeText'));await act(a,'saveName');
  await click(b,'[data-val=sent]');await act(b,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(b);
  for(const p of [a,b]){
   await click(p,'[data-val=all]');await q(p,'.friend-row .status.online').waitFor();await click(p,'.friend-row [data-do=dm]');
  }
  if(process.argv.includes('--share')){
   step='screen sharing notification';
   await visible(false);
   await click(a,'.topbar [data-do=join]');await b.waitForFunction(()=>desk.ring);
   await command('answerMuted');await a.waitForFunction(()=>desk.call&&desk.started>0);
   await click(a,'.dock [data-do=share]');await click(a,'#dialog [data-do=systemSource]');
   await q(a,'.fr-preview').waitFor();await click(a,'#dialog [data-do=start]');
   await b.waitForFunction(()=>desk.notice&&desk.label==='Показ экрана');
   assert(await b.evaluate(()=>desk.name==='Марина'&&!desk.canReply&&!desk.canRead&&!desk.canMute));
   const notice=await b.evaluate(()=>desk.nid);
   await b.evaluate(id=>hostEvent('note:'+id+':open'),notice);
   await b.waitForFunction(()=>!desk.notice);
   await q(b,'[data-do=watchShare]:visible').waitFor();
   await click(a,'.capture [data-do=stop]');await click(a,'.dock [data-do=leave]');
   await click(a,'#dialog [data-do=mediaHang]');await b.waitForFunction(()=>!desk.call);
   console.log('PASS named live share in a minimized desktop window, open does not join');
   assert.deepEqual(errors,[]);return;
  }
  step='reading';
  await send('Открытый чат');await q(b,'.entry:has-text("Открытый чат")').waitFor();
  assert.equal(await b.evaluate(()=>cards.some(s=>s.notice)),false);
  step='minimized with stale document focus';
  await visible(false);
  await send('Проверка по умолчанию');
  await b.waitForFunction(()=>desk.notice&&desk.name==='Марина'&&desk.body==='Проверка по умолчанию'&&desk.canReply);
  await command('hideNotice');await visible(true);await settings();
  assert.equal(await pref('preview').getAttribute('aria-checked'),'true');
  assert.equal(await pref('cardShares').getAttribute('aria-checked'),'true');
  await pref('preview').click();await pref('preview').locator('.switch:not(.on)').waitFor();
  await act(b,'close');await visible(false);
  await send('Приватное сообщение');
  await b.waitForFunction(()=>desk.notice&&desk.label==='Новое личное сообщение');
  const stamp=await b.evaluate(()=>desk.revision);
  assert(await b.evaluate(()=>!desk.name&&!desk.body&&!desk.noticeAvatar&&desk.noticeUntil>Date.now()&&
   !JSON.stringify(desk).includes('Приватное сообщение')));
  await command('hideNotice');await b.waitForFunction(()=>!desk.notice);
  await visible(true);
  step='settings';
  await settings();
  assert.equal(await pref('alerts').getAttribute('aria-checked'),'true');
  await click(b,'.deskLook30 summary');
  const frame=q(b,'.deskSample30 .ncCard');
  assert.equal(await frame.locator('.ncName').textContent(),'Новое сообщение');
  await pref('preview').click();
  await frame.locator('img').waitFor();
  assert.equal(await frame.locator('.ncName').textContent(),'Марина');
  await shot(q(b,'.deskLook30'),'sample-message');
  await click(b,'[data-sample=call]');
  await frame.locator('.ncActions').waitFor();
  await shot(q(b,'.deskLook30'),'sample-call');
  await style('density','tight');await style('tone','sea');await style('corner','bl');await style('seconds','8');
  await pref('animateCards').click();
  await b.waitForFunction(()=>desk.tight&&desk.tone==='sea'&&desk.corner==='bl'&&desk.still);
  assert(await frame.evaluate(el=>el.classList.contains('ncTight')&&el.classList.contains('ncStill')&&el.dataset.tone==='sea'&&el.inert));
  assert.equal(await b.evaluate(()=>JSON.parse(localStorage.getItem('frameroom-window-3')).seconds),'8');
  await shot(q(b,'.deskLook30'),'sample-tight');
  await b.setViewportSize({width:780,height:560});
  assert(await frame.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await b.setViewportSize({width:1440,height:900});
  await style('density','normal');await style('tone','auto');await style('corner','br');
  await pref('animateCards').click();
  await click(b,'.deskLook30 summary');
  await act(b,'close');
  await click(b,'.navlist [data-val=friends]');
  step='foreground, different chat';
  await send('Первая строка');await b.waitForFunction(()=>desk.body==='Первая строка');
  const firstSlot=await b.evaluate(()=>desk.nid);
  await send('Увидимся завтра?');await b.waitForFunction(()=>desk.body==='Увидимся завтра?'&&desk.noticeCount===2);
  assert(await b.evaluate(slot=>desk.slot===slot&&desk.nid!==slot,firstSlot),'reuse window only, never action token');
  assert.equal(await b.evaluate(()=>desk.name),'Марина');
  assert.equal(await b.evaluate(()=>desk.noticeUntil-desk.noticeAt),8000);
  step='private thumbnail';
  await b.waitForFunction(()=>desk.noticeAvatar?.startsWith('data:image/webp;base64,'));
  await model('message');
  step='theme during notification';
  const dark=await b.evaluate(()=>desk.theme.base);
  await click(b,'.frTitle [data-do=theme]');
  await b.waitForFunction(old=>desk.theme.base!==old,dark);
  assert(await b.evaluate(()=>desk.notice&&desk.tone==='auto'));
  await model('alternate');
  await click(b,'.frTitle [data-do=theme]');
  await b.waitForFunction(old=>desk.theme.base===old,dark);
  console.log('PASS live theme, active avatar, privacy, settings preview, size, custom accent, corner and timeout');
  await b.evaluate(old=>hostEvent('action:'+old+':open'),stamp);
  assert(await b.evaluate(()=>desk.notice&&!reports.some(m=>m.includes('opened:'))));
  await command('open');await b.waitForFunction(()=>!desk.notice&&reports.some(m=>m.includes('opened:')));
  await q(b,'.entry:has-text("Увидимся завтра?")').waitFor();
  console.log('PASS active conversation suppressed, minimized private card, preview, burst, stale click and exact chat');
  if(process.argv.includes('--stack')){
   step='three simultaneous peers';
   await click(b,'.navlist [data-val=friends]');
   const peers=[a];
   for(const who of ['Олег','Нина']){
    const p=await setup(who);
    await act(p,'addfriend');await p.fill('#newName',await b.textContent('#codeText'));await act(p,'saveName');
    await click(b,'[data-val=sent]');await act(b,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(b);
    await click(b,'[data-val=all]');await click(p,'[data-val=all]');await q(p,'.friend-row .status.online').waitFor();
    await click(p,'.friend-row [data-do=dm]');peers.push(p);
   }
   await visible(false);
   const put=async(p,text)=>{
    await p.fill('#compose',text);await p.press('#compose','Enter');await b.waitForFunction(text=>desk.body===text,text);
   };
   for(const [i,p] of peers.entries())await put(p,'Сообщение '+i);
   await b.waitForFunction(()=>desk.more.length===2);
   await put(peers[1],'Ещё одно');
   assert.deepEqual(await b.evaluate(()=>[desk,...desk.more].map(s=>s.name)),['Олег','Нина','Марина']);
   assert(await b.evaluate(()=>desk.noticeCount===2&&new Set([desk,...desk.more].map(n=>n.nid)).size===3&&cards.every(c=>JSON.stringify(c).length<=8170)));
   await model('stack');
   const target=await b.evaluate(()=>desk.more[1].nid);
   await b.evaluate(id=>hostEvent('note:'+id+':open'),target);
   await q(b,'.history article.entry:has-text("Сообщение 0")').waitFor();
   await visible(true);await b.evaluate(()=>hostEvent('quiet'));await b.waitForFunction(()=>!desk.notice);
   console.log('PASS three senders, coalescing, bounded bridge, secondary card routing and fullscreen dismissal');
   step='native group';
   for(const p of [a,b])await click(p,'.navlist [data-val=channels]');
   await act(a,'newgroup');await a.fill('#newName','Тихий чат');await act(a,'saveName');
   await act(a,'more');await act(a,'addMembers');await click(a,'#dialog [data-do=select]:has-text("Антон")');
   await act(a,'saveMembers');
   const general='.channels-tree .channel-row[data-channel-key]:has-text("Общий") .jump';
   await q(b,general).waitFor();
   await settings();await click(b,'.dnRules summary');
   const group=q(b,'[data-dn-group]');
   assert.equal(await group.inputValue(),'all');
   await click(b,'.noticeTools30:not(.noticeHealth30)>summary');
   const tone=q(b,'.noticeTone30:has-text("Тихий чат") select');
   await tone.press('End');await tone.press('Tab');
   await act(b,'close');await settings();await click(b,'.noticeTools30:not(.noticeHealth30)>summary');
   assert.equal(await tone.inputValue(),'3');
   await shot(q(b,'.noticeTools30:not(.noticeHealth30)'),'windows-tones');
   await click(b,'.noticeHealth30>summary');
   await q(b,'.noticeHealth30 .noticeCheck30:has-text("Сообщения")').waitFor();
   await shot(q(b,'.noticeHealth30'),'windows-health');
   await act(b,'close');await click(a,general);await visible(false);
   await a.fill('#compose','Детали встречи');await a.press('#compose','Enter');
   await b.waitForFunction(()=>desk.notice&&desk.label==='Новое сообщение в канале');
   assert(await b.evaluate(()=>desk.name==='Марина'&&!desk.body&&!desk.thumb&&desk.canReply&&desk.canRead&&desk.canMute&&
    !JSON.stringify(desk).includes('Тихий чат')&&!JSON.stringify(desk).includes('Детали встречи')));
   const groupID=await b.evaluate(()=>desk.nid);
   await b.evaluate(id=>hostEvent('note:'+id+':edit'),groupID);
   await b.waitForFunction(()=>desk.editing&&desk.body.includes('Тихий чат'));
   await b.evaluate(id=>{for(let i=0;i<2;i++)hostEvent('note:'+id+':reply:Ответ из карточки группы');},groupID);
   await q(a,'.entry:has-text("Ответ из карточки группы")').waitFor();
   assert.equal(await a.locator('#frameLumo .entry:has-text("Ответ из карточки группы")').count(),1);
   await a.fill('#compose','Новая тема');await a.press('#compose','Enter');
   await b.waitForFunction(id=>desk.notice&&desk.nid!==id&&desk.canMute,groupID);
   await b.evaluate(()=>hostEvent('note:'+desk.nid+':snooze'));await b.waitForFunction(()=>!desk.notice);
   await a.fill('#compose','Скрыто на час');await a.press('#compose','Enter');await b.waitForTimeout(700);
   assert.equal(await b.evaluate(()=>desk.notice),false);
   console.log('PASS group preferences, private payload and channel snooze');
   assert.deepEqual(errors,[]);return;
  }
  if(process.argv.includes('--actions')){
   const note=(cmd,id)=>b.evaluate(([cmd,id])=>hostEvent('note:'+(id||desk.nid)+':'+cmd),[cmd,id]);
   const card=text=>b.waitForFunction(text=>desk.notice&&desk.body===text,text);
   const id=()=>b.evaluate(()=>desk.nid);
   step='retained draft and stale private click';
   await b.fill('#compose','Мой черновик');
   await visible(false);await send('Первое действие');await card('Первое действие');
   const stale=await id();await note('hover');
   await b.waitForFunction(()=>desk.held&&desk.noticeUntil-Date.now()>120000);
   await note('resume');await b.waitForFunction(()=>!desk.held&&desk.noticeUntil-Date.now()<9000);
   await send('Второе действие');await card('Второе действие');
   await note('read',stale);
   assert(await b.evaluate(()=>desk.canRead&&desk.noticeCount===2));
   step='edit and two independent arrivals';
   await note('edit');await b.waitForFunction(()=>desk.editing&&desk.canReply&&desk.held);
   await model('editing');
   const editing=await id();
   await send('Пока печатаю');await b.waitForFunction(()=>desk.more.some(n=>n.body==='Пока печатаю'));
   await model('pair');
   await note('reply:Ответ: 12:30',editing);await note('reply:Ответ: 12:30',editing);
   await q(a,'.history article.entry:has-text("Ответ: 12:30")').waitFor();
   await card('Пока печатаю');
   assert.equal(await b.inputValue('#compose'),'Мой черновик');
   assert.equal(await a.locator('#frameLumo .history article.entry:has-text("Ответ: 12:30")').count(),1);
   await note('read');await b.waitForFunction(()=>!desk.notice);
   step='photo';
   await act(a,'attach');
   const [chooser]=await Promise.all([a.waitForEvent('filechooser'),act(a,'attachPhoto')]);
   const data=await a.evaluate(()=>{
    const c=document.createElement('canvas');c.width=300;c.height=200;
    const g=c.getContext('2d');g.fillStyle='#433a85';g.fillRect(0,0,300,200);g.fillStyle='#ffc042';g.beginPath();g.arc(195,66,34,0,7);g.fill();
    g.fillStyle='#44c8ba';g.beginPath();g.moveTo(0,150);g.lineTo(65,92);g.lineTo(220,146);g.lineTo(300,112);g.lineTo(300,200);g.lineTo(0,200);g.fill();
    return c.toDataURL().split(',')[1];
   });
   await chooser.setFiles({name:'Кадр.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
   await act(a,'send');await b.waitForFunction(()=>desk.media==='photo'&&desk.thumb?.startsWith('data:image/webp;base64,'));
   await model('photo');
   await note('snooze');await b.waitForFunction(()=>!desk.notice);
   step='snooze and center';
   await send('Пауза на час');await q(b,'.entry:has-text("Пауза на час")').waitFor();
   await b.waitForTimeout(400);assert.equal(await b.evaluate(()=>desk.notice),false);
   await click(b,'.navlist [data-val=friends]');await visible(true);
   await act(b,'nativeInbox30');await q(b,'.dnItem [data-dn-use]').waitFor();
   await shot(q(b,'#dialog'),'center');
   await click(b,'[data-dn-use]');await q(b,'.dnEmpty').waitFor();await act(b,'close');
   console.log('PASS hover hold, composer draft, reply once, photo, read boundary, snooze, center');
   step='quiet hours and monitor';
   await settings();await click(b,'.dnRules summary');
   const rule=q(b,'[data-dn-peer]');
   assert.equal(await rule.inputValue(),'pause');await rule.press('Home');await rule.press('Tab');
   const until=q(b,'[data-dn-time=quietTo]');
   await until.fill('22:00');await until.press('ArrowUp');await until.press('ArrowDown');await until.blur();
   assert.deepEqual(await b.evaluate(()=>{const p=JSON.parse(localStorage.getItem('frameroom-window-3'));return [p.quietFrom,p.quietTo];}),['22:00','22:00']);
   await pref('hours').click();await shot(q(b,'.dnRules'),'quiet');
   await click(b,'.deskLook30 summary');
   await b.evaluate(()=>hostEvent('monitors:3'));
   const monitor=q(b,'[data-dn-monitor]');await monitor.press('End');await monitor.press('ArrowUp');await monitor.press('Tab');
   await style('radius','24');await style('glass','90');await style('effect','slide');
   await b.waitForFunction(()=>desk.monitor===2&&desk.radius===24&&desk.glass===90&&desk.effect==='slide');
   await act(b,'close');
   await visible(false);await send('Молчим');await a.waitForTimeout(850);
   assert.equal(await b.evaluate(()=>desk.notice),false);
   await visible(true);await settings();await click(b,'.dnRules summary');await pref('hours').click();await act(b,'close');
   await visible(false);await send('Снова работаем');await card('Снова работаем');await note('read');
   console.log('PASS contact rule, overnight and all-day schedule, monitor, radius, opacity, effect');
   step='mute before answer';
   await click(a,'.topbar [data-do=join]');await b.waitForFunction(()=>desk.ring);
   await command('answerMuted');
   await b.waitForFunction(()=>desk.call&&!desk.ring&&!desk.mic&&!desk.cam);
   await a.waitForFunction(()=>desk.call&&desk.started>0);
   assert(await b.evaluate(()=>!desk.sending&&!fixture.noise.some(t=>t.track.readyState==='live'&&t.track.enabled)));
   await click(a,'.dock [data-do=leave]');await click(a,'#dialog [data-do=mediaHang]');await b.waitForFunction(()=>!desk.call);
   console.log('PASS answer without microphone and camera');
   step='return missed call';
   await a.waitForTimeout(3150);await click(a,'.topbar [data-do=join]');await b.waitForFunction(()=>desk.ring);
   await act(a,'cancelDial30');
   await b.waitForFunction(()=>desk.notice&&desk.canDial&&desk.label==='Пропущенный вызов');
   await model('missed');
   await b.waitForTimeout(3000);await note('redial');
   await a.waitForFunction(()=>desk.ring);await click(a,'[data-id="N02.decline"]');
   await b.waitForFunction(()=>!desk.ring&&!desk.call&&!desk.notice);
   console.log('PASS verified missed-call action and redial');
   assert.deepEqual(errors,[]);return;
  }
  step='off';
  await settings();await pref('alerts').click();await act(b,'close');
  await visible(false);await send('Без карточки');await q(b,'.entry:has-text("Без карточки")').waitFor();
  await b.waitForTimeout(400);assert(!(await b.evaluate(()=>desk.notice)));
  await visible(true);await settings();assert.equal(await pref('alerts').getAttribute('aria-checked'),'false');
  await pref('alerts').click();await pref('cardMessages').click();await act(b,'close');
  await visible(false);await send('Только звонки');await q(b,'.entry:has-text("Только звонки")').waitFor();
  await b.waitForTimeout(320);assert(!(await b.evaluate(()=>desk.notice)));
  await visible(true);
  step='ring';
  await click(a,'.topbar [data-do=join]');
  await b.waitForFunction(()=>desk.ring&&desk.ringUntil>Date.now());
  const popup=q(b,'#dialog.frIncoming[open]');await popup.waitFor();
  await b.waitForFunction(()=>{
   const r=document.getElementById('frameLumo').shadowRoot.querySelector('#dialog.frIncoming').getBoundingClientRect();
   return Math.abs(r.x+r.width/2-innerWidth/2)<2&&Math.abs(r.y+r.height/2-innerHeight/2)<2;
  });
  await b.waitForFunction(()=>desk.ringAvatar?.startsWith('data:image/webp;base64,'));
  await model('call');
  await shot(popup,'active-call');
  await visible(false);
  assert(await b.evaluate(()=>desk.caller==='Марина'&&!fixture.noise.length));
  step='reject';
  await command('decline');await b.waitForFunction(()=>!desk.ring&&!desk.call);
  await a.waitForTimeout(2850);
  step='answer';
  await click(a,'.topbar [data-do=join]');await b.waitForFunction(()=>desk.ring);
  await command('answer');await visible(true);
  await Promise.all([a,b].map(p=>received(p,1,0)));
  await b.waitForFunction(()=>!desk.ring&&desk.call&&!desk.cam);
  await click(a,'.dock [data-do=leave]');await click(a,'#dialog [data-do=mediaHang]');
  await b.waitForFunction(()=>!desk.call);
  step='calls disabled on desktop';
  await settings();await pref('cardCalls').click();await pref('cardMessages').click();await act(b,'close');
  await a.waitForTimeout(2900);
  await click(a,'.topbar [data-do=join]');await popup.waitFor();
  await visible(false);await b.waitForTimeout(350);assert(!(await b.evaluate(()=>desk.ring)));
  await visible(true);await click(b,'[data-id="N02.decline"]');await popup.waitFor({state:'hidden'});
  assert.deepEqual(errors,[]);
  console.log('PASS disabled notifications, centered invitation, minimize mid-ring, reject, answer with audio only, hangup');
 }catch(e){console.error('FAIL',step);throw e;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
