'use strict';
// Desktop channel sidebar, isolated local profiles and fake media only.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs');
const {confirmFriend}=require('./StudioRoutes.cjs');
async function run(){
 const {browser,server,participant,errors}=await openClients();
 const output=process.env.FR_LUMO_OUT;
 const q=(p,s)=>p.locator('#frameLumo '+s);
 const click=(p,s)=>q(p,s+':visible').first().click();
 const action=(p,k,v='')=>click(p,'[data-do="'+k+'"]'+(v?'[data-val="'+v+'"]':''));
 const show=(p,s)=>q(p,s).first().waitFor();
 const nav=(p,k)=>click(p,'.navlist [data-val="'+k+'"]');
 const tree='.channels-tree ',header=name=>'.sidebar:has(.group-title:has-text("'+name+'")) ';
 const group=name=>header(name)+tree+'.group-block:not([hidden]) ';
 const switchGroup=async(p,name)=>{
  await click(p,'#roomRail [data-do=server30][aria-label="'+name+'"]');
  await show(p,group(name));
 };
 const leave=async p=>{await click(p,'.dock [data-do=leave]');await click(p,'#dialog[open] [data-do=mediaHang]');};
 const mine=group('Дом'),shared=group('Команда');
 const active=shared+'.channel-section.voice .channel-row',members=shared+'.channel-person';
 const local=mine+'.channel-section.voice .channel-row';
 const connected=(p,n)=>p.waitForFunction(n=>fixture.pcs.filter(pc=>pc.connectionState==='connected'&&
   pc.getReceivers().some(t=>t.track.kind==='audio')).length===n,n);
 async function create(name){
  const p=await participant(name);
  await action(p,'setup');await p.locator('#frameLumo [data-choose-face]').click();await action(p,'avatar',String(({Вектор:3,АврораТестировщик:1,Скат:7})[name]));
  await p.fill('#nickname',name);await action(p,'saveIdentity');
  await p.waitForFunction(()=>!!window.discovery?.name);await nav(p,'friends');return p;
 }
 async function add(a,b){
  await action(b,'addfriend');await b.fill('#newName',await a.textContent('#codeText'));await action(b,'saveName');
  await action(a,'filter','sent');await action(a,'approveFriend');await confirmFriend(a);
  for(const p of [a,b])await action(p,'filter','all');
  await show(b,'.friend-row .status.online');
 }
 async function createGroup(p,name,guests=[]){
  await action(p,'newgroup');await p.fill('#newName',name);await action(p,'saveName');
  if(guests.length){
   await action(p,'more');await action(p,'addMembers');
   for(const guest of guests)await click(p,'#dialog [data-do=select]:has-text("'+guest+'")');
   await action(p,'saveMembers');
  }
 }
 async function createChannel(p,scope,kind,name){
  await click(p,scope+'[data-do=newchannel]');await action(p,'kind',kind);
  await p.fill('#newName',name);await action(p,'saveName');
 }
 async function snap(p,title){
  if(!output)return;
  fs.mkdirSync(output,{recursive:true});
  await q(p,'.sidebar').screenshot({path:path.join(output,title+'.png'),animations:'disabled'});
 }
 // Measure actual roles and hit areas in the rendered layout, including
 // below the fold. Scrolling the list must never require horizontal travel.
 function geometry(side){
  const all=(selector,root=side)=>[...root.querySelectorAll(selector)];
  const rect=el=>el.getBoundingClientRect(),box=rect(side),problems=[];
  const check=(ok,why)=>{if(!ok)problems.push(why);};
  const aligned=(nodes,why)=>{
   const xs=nodes.map(n=>rect(n).left);
   check(xs.length>1&&Math.max(...xs)-Math.min(...xs)<=1.5,why+' '+xs.map(Math.round));
  };
  const noOverlap=(nodes,why)=>{
   for(const [i,node] of nodes.entries()){
    const a=rect(node);
    for(const b of nodes.slice(i+1).map(rect))
     check(Math.min(a.right,b.right)-Math.max(a.left,b.left)<=1||
      Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)<=1,why);
   }
  };
  check(box.left>=0&&box.right<=innerWidth+1,'offscreen drawer');
  for(const el of [side,...all('.channels-tree,.group-block,.channel-item,.channel-row,.channel-person')])
   check(el.scrollWidth<=el.clientWidth+1,el.classList[0]+' overflow '+(el.scrollWidth-el.clientWidth));
  aligned(all('.group-indent .channel-row .jump>svg'),'channel icons');
  aligned(all('.group-indent .channel-summary>.truncate'),'channel titles');
  aligned(all('.group-indent .channel-section .sectionFold'),'section headings');
  for(const row of all('.group-indent .channel-row,.group-head,.channel-create,.branchHead')){
   const buttons=all('button',row);
   noOverlap(buttons,'overlapping channel actions');
   const jump=row.querySelector('.jump.channel');
   if(jump){
    const parts=all('.jump>svg,.channel-summary>.truncate,.access-badge,.seat-count,.channel-unread,.mention-badge,.channel-live',row);
    noOverlap(parts,'overlapping status');
    for(const part of parts){
     const r=rect(part),parent=rect(jump);
     check(r.width>0&&r.height>0&&r.left>=parent.left-1&&r.right<=parent.right+1&&
      r.top>=parent.top-1&&r.bottom<=parent.bottom+1,'clipped '+part.classList[0]);
    }
   }
   for(const button of buttons){
    const r=rect(button),id=button.dataset.do;
    check(button.getAttribute('aria-label')||button.textContent.trim(),'unnamed '+id);
    check(r.height>=24&&r.width>0&&r.left>=box.left-1&&r.right<=box.right+1,'bounds '+id);
    if(button.closest('.channel-create'))check(button.scrollWidth<=button.clientWidth+1,'clipped '+id);
    if(button.matches('.ib')){
     check(r.width>=24,'narrow '+id);
     // Desktop reveals the optional edit buttons on hover or keyboard focus.
     if(button.matches('[data-id="G02.options"],[data-id="G02.editSection"]')&&+getComputedStyle(button).opacity===0){
      button.focus({preventScroll:true});
      check(button.matches(':focus'),'unfocusable '+id);
     }
     check(+getComputedStyle(button).opacity>0,'invisible '+id);
    }
   }
  }
  const members=all('.group-indent .channel-person');
  check(members.length>=2,'missing members');
  aligned(all('.channel-person .avatar'),'avatars');
  aligned(all('.channel-person .truncate'),'member names');
  for(const member of members){
   const text=member.querySelector('.truncate'),avatar=member.querySelector('.avatar');
   const head=member.closest('.channel-item').querySelector('.channel-summary>.truncate');
   check(rect(avatar).left>=rect(head).left-3,'member indentation');
   check(rect(text).width>=52&&rect(text).left>=rect(avatar).right,'clipped participant');
   noOverlap([...member.children],'overlapping participant controls');
  }
  return {width:Math.round(box.width),issues:[...new Set(problems)]};
 }
 async function dismiss(p){
  const flash=p.locator('#dismissFlash');
  if(await flash.isVisible())await flash.click({timeout:900}).catch(async e=>{if(await flash.isVisible())throw e;});
  await q(p,'#toast.visible').waitFor({state:'hidden'});
 }
 async function closeWithEscape(p,s){await p.keyboard.press('Escape');await q(p,s).waitFor({state:'hidden'});}
 async function frame(p,width,height){
  await p.setViewportSize({width,height});
  if(!await q(p,'.sidebar').isVisible())await click(p,'.call-heading .open-side');
  await show(p,'.sidebar');await q(p,members).last().evaluate(el=>el.scrollIntoView({block:'nearest',inline:'nearest'}));
  await p.mouse.move(1,1);
  await p.evaluate(()=>document.fonts.ready.then(()=>true));
 }
 let phase='creating fixtures';
 try{
  const [a,b,c]=await Promise.all(['Вектор','АврораТестировщик','Скат'].map(create));
  await add(b,a);await add(b,c);
  await Promise.all([a,b,c].map(p=>nav(p,'channels')));
  await createGroup(a,'Дом');
  await createChannel(a,mine,'voice','Друзья');
  await createGroup(b,'Команда',['Вектор','Скат']);
  await createChannel(b,shared,'stream','Вечер игр');
  await createChannel(b,shared,'voice','Прямой разговор с командой');
  // 3.0 shows one group at a time. Change groups via the rail, preserving
  // the open call and verifying both owner and member access separately.
  await switchGroup(a,'Команда');
  await switchGroup(c,'Команда');
  await click(b,'.voice-lobby [data-do=join]');await show(b,'.dock');
  await show(a,members+':has-text("Аврора")');
  await click(a,active+' .jump');await connected(a,1);await connected(b,1);
  await show(a,members+':has-text("Вектор")');
  await show(a,active+' .seat-count:has-text("2/6")');
  await show(a,active+' .jump.active');
  if(await a.locator('#frameLumo').getAttribute('data-theme')!=='night')await action(a,'theme');
  const transport=await a.evaluateHandle(()=>fixture.pcs.find(pc=>pc.connectionState==='connected'&&
    pc.getReceivers().some(t=>t.track.kind==='audio')));
  const sameCall=async()=>assert(await transport.evaluate(pc=>pc.connectionState==='connected'&&
    pc.getReceivers().some(t=>t.track.kind==='audio'&&t.track.readyState==='live')));
  phase='role-specific actions';
  for(const [scope,owner] of [[mine,true],[shared,false]]){
   const name=owner?'Дом':'Команда';
   await switchGroup(a,name);
   if(owner){await show(a,local);await show(a,tree+'.current-channel .channel-person');}
   assert.equal(await q(a,header(owner?'Дом':'Команда')+'[data-do=newCategory]').count(),Number(owner));
   for(const cmd of ['newchannel','channelAccess'])
    assert.equal(await q(a,scope+'[data-do='+cmd+']').count(),Number(owner),cmd);
   assert.equal(await q(a,scope+'[data-do=moveChannel]').count(),owner?2:0);
   assert.equal(await q(a,scope+'.voice [data-do=channelChat]').count(),1);
   assert.equal(await q(a,scope+'.voice [data-do=channelAlerts]').count(),Number(!owner));
   await click(a,header(name)+'[data-do=groupMenu30]');
   assert.equal(await q(a,'#dialog [data-do=groupAlerts30]').count(),1);
   await closeWithEscape(a,'#dialog[open]');
   await sameCall();
  }
  await click(a,active+' .jump');await show(a,'.dock');
  phase='third participant';
  await click(c,active+' [data-do=join]');await connected(c,2);await connected(a,2);
  await show(a,active+' .seat-count:has-text("3/6")');
  await show(a,members+':has-text("Скат")');
  assert.equal(await q(a,members).count(),3);await sameCall();
  await leave(c);await connected(a,1);
  await show(a,active+' .seat-count:has-text("2/6")');await sameCall();

  phase='synthetic screen share';
  await click(b,'.dock [data-do=share]');await click(b,'#dialog [data-do=systemSource]');
  await show(b,'.fr-preview');await click(b,'#dialog [data-do=start]');
  await show(b,'.fr-player');await show(a,active+' .hot');
  await show(a,active+' .channel-live:has-text("Эфир")');
  await dismiss(a);
  const failures=[];
  for(const theme of ['night','day']){
   if(theme==='day')await action(a,'theme');
   const sizes=[];
   for(const [width,height] of [[1440,885],[1024,720],[768,650],[420,740],[360,640],[320,535]]){
    phase='layout '+theme+' '+width;await frame(a,width,height);
    const info=await q(a,'.sidebar').evaluate(geometry);
    if(info.issues.length)failures.push([phase,info.issues]);
    sizes.push(info.width);
    if(width===1440||width===360)await snap(a,theme+'-panel-'+width);
    if(width===320){
     phase='narrow participant actions';
     const peer=members+':has-text("Аврора")';
     await click(a,peer);await show(a,'#popup #participantVolume');
     assert(await q(a,'#popup').evaluate(p=>{
      const r=p.getBoundingClientRect();return r.left>=0&&r.top>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;
     }));
     await closeWithEscape(a,'#popup .participant-menu');
     await click(a,active+' [data-do=channelAlerts]');await show(a,'#popup .channel-alerts');
     await closeWithEscape(a,'#popup .channel-alerts');
     await closeWithEscape(a,'.sidebar');
    }
   }
   console.log('Channel list widths',theme,sizes.join('/'));await frame(a,1440,885);
  }
  phase='owner panel with live stream';
  await dismiss(b);
  for(const width of [1440,1024,360,320]){
   await frame(b,width,780);
   const info=await q(b,'.sidebar').evaluate(geometry);
   if(info.issues.length)failures.push(['owner '+width,info.issues]);
   await snap(b,'owner-'+width);
   if(width===320)await closeWithEscape(b,'.sidebar');
  }
  await frame(b,1440,900);
  await click(b,'.capture [data-do=stop]');
  await q(b,'.capture [data-do=stop]').waitFor({state:'hidden'});
  assert.equal(await q(b,'#dialog[open]').count(),0);
  await q(a,active+' .hot').waitFor({state:'hidden'});await sameCall();
  phase='owner settings and keyboard';
  await switchGroup(a,'Дом');
  await click(a,local+' [data-do=channelAccess]');await show(a,'#dialog [data-do=toggleAccess]');
  await click(a,'#dialog [data-do=configBell30]');await show(a,'#channelAlerts30 [data-do=setChannelAlerts]');
  await click(a,'#dialog [data-do=configBell30]');
  await closeWithEscape(a,'#dialog[open]');
  await click(a,local+' [data-do=moveChannel]');await show(a,'#channelDestination');
  await closeWithEscape(a,'#dialog[open]');
  await switchGroup(a,'Команда');
  await q(a,header('Команда')+'[data-do=groupMenu30]').press('Enter');
  await q(a,'#dialog [data-do=groupAlerts30]').press('Enter');await show(a,'#dialog[open] [data-zone=G06]');
  await closeWithEscape(a,'#dialog[open] [data-zone=G06]');
  await q(a,active+' [data-do=channelChat]').press('Enter');await show(a,'.rail-chat');
  await click(a,'.dock [data-do=toggleChat]');
  await click(a,header('Команда')+'.group-title');await show(a,tree+'.current-channel .channel-person');
  assert.equal(await q(a,members).count(),0);
  await click(a,header('Команда')+'.group-title');await show(a,members);
  assert.equal(await q(a,tree+'.current-channel').count(),0);await sameCall();
  await transport.dispose();
  console.log('Panel controls OK: owner, guest, drawer, keyboard, chat, collapsed call, 2/6 to 3/6 to 2/6');
  phase='layout checks';
  assert.deepEqual(failures,[],JSON.stringify(failures.slice(0,2)));
  console.log('Panel layout OK: aligned titles, visible tools, channel status, live stream, both themes');
  await leave(a);await connected(b,0);await leave(b);
  assert.deepEqual(errors,[]);
 }catch(error){
  throw Error('Channel sidebar: '+phase+' failed, '+error.message.slice(0,680)+' at '+error.stack.split('\n').filter(line=>line.includes('LumoChannelPanel.cjs:')).join(' '));
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
