'use strict';
// Real Lumo controls and friend transport in two temporary browser contexts.
// ClientHarness keeps discovery local and mutes audio at the browser level.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');

async function run(){
 const {browser,server,participant,errors}=await openClients(),out=process.env.FR_LUMO_OUT;
 const el=(p,q)=>p.locator('#frameLumo '+q).first();
 const show=(p,q)=>el(p,q).waitFor();
 const hide=(p,q)=>el(p,q).waitFor({state:'hidden'});
 const click=(p,q)=>el(p,q+':visible').click();
 const act=(p,a,v)=>click(p,'[data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':''));
 const nav=(p,v)=>click(p,'.navlist [data-val="'+v+'"]');
 const tree='.channels-tree ',row=name=>tree+'.channel-row[data-channel-key]:has-text("'+name+'")';
 const jump=name=>row(name)+' .jump';
 const menu='#popup .channel-alerts',choice=v=>menu+' [data-do=setChannelAlerts][data-val='+v+']';
 const general='Общий',plans='Планы',voice='Игровая';
 async function setup(name,avatar){
  const p=await participant(name);p.setDefaultTimeout(15000);
  await act(p,'setup');await p.locator('#frameLumo [data-choose-face]').click();await act(p,'avatar',avatar);await p.fill('#nickname',name);
  await act(p,'saveIdentity');await p.waitForFunction(()=>!!window.discovery?.name);
  await show(p,'.my-face .status.online');await nav(p,'friends');return p;
 }
 async function open(p,name,expected,header=''){
  if(header){
   await click(p,header+' [data-do=channelAlerts]');
   const select=el(p,'#dialog [data-id="G06.mode"]');
   assert.equal(await select.inputValue(),expected);
   assert.deepEqual(await select.locator('option').evaluateAll(opts=>opts.map(o=>o.value)),['all','mentions','silent']);
   return;
  }
  else await el(p,jump(name)).click({button:'right'});
  await show(p,choice(expected)+'[aria-checked=true]');
  assert.equal(await p.locator('#frameLumo '+menu+' [data-do=setChannelAlerts][aria-checked=true]').count(),1);
  for(const v of ['all','mentions','silent'])await show(p,choice(v));
 }
 async function close(p,mode){
  if(await el(p,'#dialog[open] [data-zone=G06]').isVisible()){
   if(mode)await el(p,'#dialog [data-id="G06.mode"]').selectOption(mode);
   await click(p,'#dialog [data-id="G06.done"]');await hide(p,'#dialog[open] [data-zone=G06]');return;
  }
  if(mode)await click(p,choice(mode));else await p.keyboard.press('Escape');
  await hide(p,menu);
 }
 async function verify(p,name,mode){await open(p,name,mode);await close(p);}
 const connected=p=>p.waitForFunction(()=>fixture.pcs.some(pc=>pc.connectionState==='connected'&&
  pc.getReceivers().some(r=>r.track.kind==='audio')));
 let phase='profiles';
 try{
  const [a,b]=await Promise.all([setup('Маша','3'),setup('Максим','7')]);
  await act(b,'addfriend');await b.fill('#newName',await a.textContent('#codeText'));await act(b,'saveName');
  await act(a,'filter','sent');await act(a,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(a);
  for(const p of [a,b])await act(p,'filter','all');
  await show(b,'.friend-row .status.online');
  phase='group and channels';
  for(const p of [a,b])await nav(p,'channels');
  await act(a,'newgroup');await a.fill('#newName','Свои люди');await act(a,'saveName');
  await act(a,'more');await act(a,'addMembers');await click(a,'#dialog [data-do=select]:has-text("Максим")');
  await act(a,'saveMembers');await show(b,row(general));
  for(const name of [plans,voice]){
   await click(a,tree+'[data-do=newchannel]');
   if(name===voice)await act(a,'kind','voice');
   await a.fill('#newName',name);await act(a,'saveName');await show(b,row(name));
  }
  phase='text header and voice context menu';
  for(const p of [a,b])await click(p,jump(general));
  await verify(b,general,'all');
  const groupButton='.groupCover [data-do=groupMenu30]';
  await click(b,groupButton);await click(b,'#dialog [data-do=groupAlerts30]');
  const groupMode=el(b,'#dialog [data-id="G06.mode"]');
  assert.equal(await groupMode.inputValue(),'all');
  await close(b,'mentions');await verify(b,general,'mentions');
  await open(b,general,'mentions','.topbar');await close(b,'all');
  await open(b,voice,'mentions');await close(b,'silent');
  await show(b,jump(general)+'[aria-current=page]');
  assert.equal(await b.locator('#frameLumo .dock, #frameLumo .session-strip').count(),0);
  await verify(b,general,'all');await verify(b,plans,'mentions');
  await verify(a,general,'all');await verify(a,voice,'all');
  await el(b,jump(plans)).press('Shift+F10');
  await show(b,choice('mentions'));
  await click(b,menu+' [data-do=snoozeChannel][data-val="60"]');await hide(b,menu);
  await show(b,row(plans)+' [data-alert=snoozed]');
  phase='group override and pinned shortcut';
  const mute=n=>menu+' [data-do=muteGroup][data-val="'+n+'"]';
  const pause=n=>'#dialog[open] [data-zone=G06] [data-pause="'+n+'"]';
  async function muteSheet(n){
   await click(b,groupButton);await click(b,'#dialog [data-do=groupAlerts30]');
   await show(b,pause(n));await click(b,pause(n));await close(b);
  }
  const pin=menu+' [data-do=pinChannel]';
  await open(b,plans,'mentions');await click(b,pin);await hide(b,menu);
  await show(b,'.pinned-channels .jump:has-text("Планы")');await hide(a,'.pinned-channels');
  await el(b,'.groupCover .group-title').click({button:'right'});await show(b,mute(-1));
  await click(b,mute(-1));await hide(b,menu);await show(b,groupButton+'[data-alert=silent]');
  await show(a,groupButton+'[data-alert=group]');
  phase='profile reload';
  await b.reload();await b.waitForFunction(()=>!!window.discovery?.name);
  await nav(b,'friends');await show(b,'.friend-row .status.online');await nav(b,'channels');
  await show(b,groupButton+'[data-alert=silent]');
  await show(b,'.pinned-channels [data-alert=silent]');
  await click(b,'.groupCover .group-title');await hide(b,tree+'.group-indent');
  await click(b,'.pinned-channels .jump');await show(b,tree+'.group-indent');
  await muteSheet(0);
  await show(b,groupButton+'[data-alert=group]');await show(b,row(general)+' [data-alert=all]');
  await show(b,'.pinned-channels [data-alert=snoozed]');await verify(b,general,'all');
  await verify(b,voice,'silent');await open(b,plans,'mentions');
  await click(b,menu+' [data-do=snoozeChannel][data-val="0"]');await hide(b,menu);
  await hide(b,row(plans)+' [data-alert=snoozed]');await verify(b,plans,'mentions');
  // Use a private notification stub. No permission prompt or system toast.
  await b.evaluate(()=>{
   fixture.notes=[];fixture.focused=false;
   document.hasFocus=()=>fixture.focused;
   window.Notification=class{
    static permission='granted';
    static async requestPermission(){return 'granted';}
    constructor(title,options){this.title=title;this.options=options;fixture.notes.push(this);}
    close(){this.closed=true;}
   };
  });
  await act(b,'settings');await act(b,'alerts');
  if(await b.isVisible('#dismissFlash'))await b.click('#dismissFlash');
  // Measure only between messages, before either profile joins voice.
  await b.evaluate(()=>{
   const start=AudioBufferSourceNode.prototype.start;
   fixture.alerts=[];
   AudioBufferSourceNode.prototype.start=function(...args){
    const result=start.apply(this,args);
    if(!this.loop&&this.buffer&&this.buffer.getChannelData(0).some(x=>Math.abs(x)>.001))
     fixture.alerts.push(Math.round(this.buffer.duration*1000));
    return result;
   };
  });
  let unread=0;
  async function send(text,mention,audible){
   await show(b,jump(plans)+'[aria-current=page]');
   const before=await b.evaluate(()=>fixture.alerts.length);
   if(mention){
    await a.fill('#compose','@Ма');await click(a,'#mentionList [data-do=mention]:has-text("Максим")');
    await a.keyboard.insertText(text);
   }else await a.fill('#compose',text);
   await a.press('#compose','Enter');
   await show(b,row(general)+' .channel-unread:text-is("'+(++unread)+'")');
   if(audible)await b.waitForFunction(n=>fixture.alerts.length>n,before);
   // A silent message must stay silent through the alert throttle window.
   await b.waitForTimeout(1650);
   const sounds=await b.evaluate(n=>fixture.alerts.slice(n),before);
   assert.deepEqual(sounds,audible?[mention?300:82]:[],text);
  }
  phase='all messages';
  await send('Сегодня собираемся в восемь?',false,true);
  assert.deepEqual(await b.evaluate(()=>fixture.notes.map(n=>[n.title,n.options.body,n.options.silent])),
   [['FrameRoom','Новое сообщение в канале',true]]);
  await b.evaluate(()=>{fixture.focused=true;fixture.notes[0].onclick();});
  await show(b,jump(general)+'[aria-current=page]');await hide(b,row(general)+' .channel-unread');
  await click(b,jump(plans));unread=0;
  phase='mentions only';
  await open(b,general,'all');await close(b,'mentions');
  await send('Буду в Игровой чуть раньше.',false,false);
  await send('успеваешь к началу?',true,true);
  await b.evaluate(()=>{fixture.focused=false;});
  await open(b,general,'mentions');
  await click(b,menu+' [data-do=snoozeChannel][data-val="15"]');await hide(b,menu);
  await send('сообщение во время паузы',true,false);
  await show(b,row(general)+' .mention-badge');
  phase='silent with unread messages';
  await open(b,general,'mentions');await close(b,'silent');
  await send('Начнём с короткой разминки.',false,false);
  await send('присоединяйся, когда освободишься.',true,false);
  assert.equal(await b.evaluate(()=>fixture.notes.length),1);
  await b.evaluate(()=>{fixture.focused=true;});
  await click(b,jump(general));await show(b,'.entry:has-text("присоединяйся")');
  if(out){
   fs.mkdirSync(out,{recursive:true});
   if(await b.locator('#frameLumo').getAttribute('data-theme')!=='night')await act(b,'theme');
   await hide(b,'#toast.visible');await open(b,general,'silent');
   await b.screenshot({path:path.join(out,'channel-alerts.png'),animations:'disabled',mask:[
    b.locator('#codeText, #frameLumo .my-code, #frameLumo [data-call-code], #frameLumo [data-pair-code]')
   ]});
   await close(b);
   await open(b,plans,'mentions');
   await b.screenshot({path:path.join(out,'channel-pause.png'),animations:'disabled'});
   await close(b);
   await show(b,'.groupCover');
   await click(b,groupButton);await click(b,"#dialog [data-do=groupAlerts30]");await show(b,pause(-1));
   await b.screenshot({path:path.join(out,'group-alerts.png'),animations:'disabled'});
   await close(b);
   await muteSheet(15);
   await show(b,groupButton+'[data-alert=snoozed]');
   await muteSheet(0);
   await b.screenshot({path:path.join(out,'channel-overview.png'),animations:'disabled'});
  }
  await open(b,plans,'mentions');await click(b,pin);await hide(b,'.pinned-channels');
  phase='change preferences without rejoining voice';
  await click(a,jump(voice));await show(a,'.dock');
  await show(b,tree+'.channel-item:has-text("Игровая") .channel-person:has-text("Маша")');
  await click(b,jump(voice));await Promise.all([connected(a),connected(b)]);
  const pc=await b.evaluateHandle(()=>fixture.pcs.find(pc=>pc.connectionState==='connected'&&
   pc.getReceivers().some(r=>r.track.kind==='audio')));
  await open(b,voice,'silent');await close(b,'all');
  // The wide layout intentionally hides the duplicate header bell when
  // the active channel already has one in the sidebar.
  await b.setViewportSize({width:1140,height:900});
  await open(b,voice,'all','.call-heading');await close(b,'mentions');
  for(const [mute,mode] of [[-1,'silent'],[0,'mentions']]){
   await b.setViewportSize({width:1440,height:900});
   await muteSheet(mute);
   await b.setViewportSize({width:1140,height:900});
   await show(b,'.call-heading [data-alert='+mode+']');
  }
  await b.setViewportSize({width:1440,height:900});
  await verify(b,voice,'mentions');await verify(b,general,'silent');await verify(a,general,'all');
  assert(await pc.evaluate(connection=>connection.connectionState==='connected'));
  await pc.dispose();
  for(const p of [a,b]){
   await show(p,'.dock [data-do=mic]:not(.off)');assert.equal(await p.evaluate(()=>fixture.noise.length),1);
  }
  for(const p of [b,a]){await click(p,'.dock [data-do=leave]');await click(p,'#dialog [data-do=mediaHang]');}
  phase='multi-group overview and pin across collapsed sections';
  await nav(b,'channels');await open(b,plans,'mentions');await click(b,pin);
  for(const [group,kind,name] of [['Вечер кино','stream','Кинозал'],['Команда','voice','Тренировочная комната']]){
   await act(b,'newgroup');await b.fill('#newName',group);await act(b,'saveName');
   await show(b,'.groupCover:has-text("'+group+'")');await click(b,groupButton);await click(b,'#dialog [data-do=newchannel]');
   await act(b,'kind',kind);await b.fill('#newName',name);await act(b,'saveName');
  }
  if(!await el(b,'#roomRail').isVisible())await nav(b,'channels');
  await click(b,'#roomRail [data-do=server30][aria-label="Вечер кино"]');
  await open(b,'Кинозал','all');await click(b,pin);
  await click(b,'#roomRail [data-do=server30][aria-label="Команда"]');
  await muteSheet(-1);
  await show(b,'.groupCover:has-text("Команда") [data-alert=silent]');
  await show(b,'.pinned-channels .jump:has-text("Кинозал")');
  for(const width of [1440,1120]){
   await b.setViewportSize({width,height:960});
   await b.mouse.move(width-15,940);
   assert(await el(b,'.channels-tree').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'overflow in sidebar');
   assert(await el(b,'.workspace').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'overflow in overview');
   if(out){
    await b.screenshot({path:path.join(out,'overview-'+width+'.png'),animations:'disabled'});
    if(width===1440)await act(b,'theme');
   }
  }
  phase='offline history is delivered silently after a real disconnect';
  await click(b,'#roomRail [data-do=server30][data-room="0"]');
  await open(b,general,'silent');await close(b,'all');
  await click(b,jump(plans));await nav(a,'friends');
  await show(a,'.friend-row .status.online');
  const url=b.url();
  // A same-origin blank page tears down the client without losing the test
  // profile or causing insecure-context errors in the media fixtures.
  const offline=new URL('/offline.html',url).href;
  await b.route(offline,r=>r.fulfill({contentType:'text/html',body:'<!doctype html><title>Offline</title>'}));
  await b.goto(offline);
  await el(a,'.friend-row .status[data-presence=offline]').waitFor({state:'attached'});
  await nav(a,'channels');await click(a,jump(general));
  await a.fill('#compose','@Ма');await click(a,'#mentionList [data-do=mention]:has-text("Максим")');
  await a.keyboard.insertText('архив канала');await a.press('#compose','Enter');
  await show(a,'.entry:has-text("архив канала")');
  await b.addInitScript(()=>{
   window.queuedNotices=[];
   document.hasFocus=()=>false;
   window.Notification=class{
    static permission='granted';
    constructor(title,options){queuedNotices.push(options.body);}
    close(){}
   };
   const start=AudioBufferSourceNode.prototype.start;
   AudioBufferSourceNode.prototype.start=function(...args){
    if(this.buffer)queuedNotices.push(Math.round(this.buffer.duration*1000));
    return start.apply(this,args);
   };
  });
  await b.goto(url);await b.waitForFunction(()=>!!window.discovery?.name);
  await nav(b,'channels');await show(b,row(general)+' .mention-badge');
  await b.waitForTimeout(450);
  assert.deepEqual(await b.evaluate(()=>queuedNotices),[],'historical mention must not alert');
  await click(b,jump(general));await show(b,'.entry:has-text("архив канала")');
  assert.equal(await b.locator('#frameLumo .entry:has-text("архив канала")').count(),1);
  assert.deepEqual(errors,[]);
  console.log('Lumo channel alerts OK: per-person, per-channel, reload, audio, unread badges and ongoing voice');
 }catch(e){console.error('Channel alerts failed during '+phase);throw e;}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.stack?.slice(0,740));process.exitCode=1;});
