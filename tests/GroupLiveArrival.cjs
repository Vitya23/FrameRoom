'use strict';
// Two disposable clients. Only vary the timestamp at message creation, before
// encryption. Delivery, local persistence, layout and focus events are real.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
const q=(p,s)=>p.locator('#frameLumo '+s).first();
const act=(p,k,scope='',val='')=>q(p,scope+' [data-do="'+k+'"]'+(val?'[data-val="'+val+'"]':'')+':visible').click();
const modal=(p,k)=>act(p,k,'#dialog[open]');
const nav=(p,v)=>act(p,'navigate','.navlist',v);
async function run(){
 const {browser,server,participant,errors}=await openClients();
 const setup=async(mobile,name)=>{
  const web=mobile?process.env.FR_FULL_WEB:process.env.FR_DESKTOP_WEB;
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?web:undefined});
  p.setDefaultTimeout(10000);
  const src=fs.readFileSync(path.join(web,'stream','lumo-v3.js'),'utf8');
  const post='at:Date.now(),author:self(),text:clean(text,3000)';
  assert.equal(src.split(post).length,2);
  await p.route('**/stream/lumo-v3.js*',route=>route.fulfill({contentType:'text/javascript',
   body:src.replace(post,'at:fixture.sentAt||Date.now(),author:self(),text:clean(text,3000)')}));
  await p.addInitScript(guest,mobile);
  await p.addInitScript(()=>addEventListener('DOMContentLoaded',()=>{
   const proto=FrameFriendNetwork.prototype,attach=proto.channel;
   proto.channel=function(...args){window.network=this;return attach.apply(this,args);};
  }));
  await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await modal(p,'saveIdentity');await q(p,'.my-face .online').waitFor();
  if(mobile)await nav(p,'account');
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
  await act(pc,'newgroup');await pc.fill('#newName','Хронология');await modal(pc,'saveName');
  await act(pc,'more','.chatHead');await act(pc,'addMembers','#popup');await modal(pc,'select');await modal(pc,'saveMembers');
  await act(phone,'list30');await nav(phone,'channels');
  await act(phone,'room','.group-indent');await q(phone,'#compose').waitFor();
  async function post(from,to,text,at){
   await from.evaluate(t=>fixture.sentAt=t,at);
   await from.fill('#compose',text);await from.press('#compose','Enter');
   await q(to,'.history article:has-text("'+text+'")').waitFor();
  }
  // A live participant is 45 seconds behind. The message is already in the
  // chat when the notification fires. It must be visible to a reader at end.
  for(let i=0;i<18;i++)await post(pc,phone,'Поток '+(100+i),Date.now());
  const checks=[];
  for(const [from,to,tag] of [[pc,phone,'Android'],[phone,pc,'Windows']]){
   const text='Свежая реплика '+tag;
   await post(from,to,text,Date.now()-45000);
   await to.waitForTimeout(250);
   const res=await q(to,'.history').evaluate((node,text)=>{
    const rows=[...node.querySelectorAll('article')],row=rows.find(el=>el.textContent.includes(text));
    const box=node.getBoundingClientRect(),m=row.getBoundingClientRect();
    return {visible:m.bottom>box.top&&m.top<box.bottom,position:rows.indexOf(row)+1,count:rows.length,
      bottom:Math.round(node.scrollHeight-node.clientHeight-node.scrollTop)};
   },text);
   console.log(tag,res);checks.push(res);
  }
  for(const res of checks)assert(res.visible&&res.bottom<3,'a new group message disappeared above the last screen');
  console.log('PASS new group messages visible at tail on desktop and Android with skewed clocks');
  await phone.evaluate(()=>testAlerts.lifecycle(false));
  await post(pc,phone,'После сворачивания',Date.now()-45000);
  await phone.evaluate(()=>testAlerts.lifecycle(true));
  const onceAtEnd=async(p,text)=>{
   await p.waitForTimeout(350);
   const rows=p.locator('#frameLumo .history article');
   assert.equal(await rows.filter({hasText:text}).count(),1);
   assert((await rows.last().innerText()).includes(text),'expected last message '+text);
   assert(await q(p,'.history').evaluate(n=>n.scrollHeight-n.scrollTop-n.clientHeight<4));
  };
  await onceAtEnd(phone,'После сворачивания');
  console.log('PASS background to foreground, one visible fresh group row');
  // Replace a terminal discovery instance while its established peer stays open.
  await pc.evaluate(()=>{
   window.carry=Array.from(network.links.values())[0];
   network.s.dispatchEvent(new Event('reconnectFailed'));network.boot();
  });
  await pc.waitForFunction(()=>network.online&&network.carriers.has(carry.sdk)&&network.links.get(carry.peer)===carry);
  await post(phone,pc,'Сохранённый канал',Date.now());
  await onceAtEnd(pc,'Сохранённый канал');
  console.log('PASS authenticated message on preserved channel after discovery restart');
  for(const p of [phone,pc])await p.evaluate(()=>network.status(false,'retry'));
  await pc.evaluate(()=>carry.drop());
  for(const p of [phone,pc])await p.waitForFunction(()=>!network.links.size);
  assert(await pc.evaluate(()=>!network.carriers.size));
  const queued='Из очереди после обрыва';
  await post(pc,pc,queued,Date.now());
  assert.equal(await phone.locator('#frameLumo .history article').filter({hasText:queued}).count(),0);
  await Promise.all([pc,phone].map(p=>p.evaluate(()=>network.ready())));
  await q(phone,'.history article:has-text("'+queued+'")').waitFor();
  await onceAtEnd(phone,queued);
  console.log('PASS disconnected group queue, no duplicate or missing message on redial');
  for(const p of [pc,phone]){
   await act(p,'record');await modal(p,'allowNote');
   await q(p,'[data-do=stopNote]:enabled').waitFor();
   await p.waitForTimeout(600);
   await act(p,'stopNote');await q(p,'[data-do=sendNote]').waitFor();
   assert(await p.evaluate(()=>fixture.noise.length===1&&fixture.noise[0].track.readyState==='ended'));
  }
  console.log('PASS explicit voice note to local draft, capture released on both clients');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
