'use strict';
// Local discovery only. Three isolated ephemeral browser contexts, one
// Android bridge fixture. No real native devices, endpoints or profiles.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
const {open,friends,groupTab,act,modal,show,click}=require('./VoiceContinuity.cjs');
assert(process.env.FR_DESKTOP_WEB&&process.env.FR_FULL_WEB,'Use isolated Windows/Android web roots');

function observe(){
 addEventListener('DOMContentLoaded',()=>{
  const counters=window.groupTest={sent:0,received:0,privatePackets:0};
  const cls=FrameFriendNetwork.prototype,send=cls.groupSend,receive=cls.groupReceive;
  cls.groupSend=function(id,body,...args){
   const ok=send.call(this,id,body,...args);
   if(ok&&!this.book.contacts[id]&&body.op==='begin'&&body.body?.kind==='message')counters.sent++;
   return ok;
  };
  cls.groupReceive=function(id,link,body){
   if(!this.book.contacts[id]&&body.op==='begin'&&body.body?.kind==='message')counters.received++;
   return receive.call(this,id,link,body);
  };
  const ready=cls.ready;
  cls.ready=function(){
   window.groupTestNetwork=this;
   if(!this.observed){
    this.observed=true;
    const incoming=this.cb.receive;
    this.cb.receive=(id,m,...args)=>{
     if(!this.book.contacts[id]&&['chat','pushRoute'].includes(m.op))counters.privatePackets++;
     return incoming(id,m,...args);
    };
   }
   return ready.call(this);
  };
 });
}
async function run(){
 const {browser,participant,server,errors}=await openClients(true,false);
 const names=['Ведущий','Второй','Третий'],all=[];
 let stage='setup',external=0;
 try{
  for(const [i,name] of names.entries()){
   const p=await participant(name,{hybrid:true,friends:true,androidWeb:i===2?process.env.FR_FULL_WEB:undefined});
   p.on('request',request=>{
    const url=new URL(request.url());
    if(/^https?:$/.test(url.protocol)&&url.hostname!=='127.0.0.1')external++;
   });
   await p.addInitScript(observe);all.push(p);
  }
  const [owner,b,c]=all;
  await Promise.all(all.map((p,i)=>open(p,names[i],i===2)));
  stage='friendships to the owner only';
  await friends(b,owner);await groupTab(owner,'friends');await friends(c,owner);
  const [aId,bId,cId]=await Promise.all(all.map(p=>p.evaluate(()=>network.me.id)));
  for(const [p,id] of [[b,cId],[c,bId]])assert(await p.evaluate(id=>!network.book.contacts[id]&&!network.links.has(id),id));
  await Promise.all(all.map(async p=>{await p.setViewportSize({width:1100,height:710});await groupTab(p);}));
  stage='create group with two non-friends';
  await act(owner,'newgroup');await owner.fill('#newName','Клуб');
  for(const name of names.slice(1))await click(owner,'#dialog [data-id="G01.choose"]:has-text("'+name+'")');
  await modal(owner,'saveName');
  stage='receive membership before owner exits';
  await Promise.all([[b,cId],[c,bId]].map(async ([p,id])=>{
   await show(p,'.group-indent .channel-section.text');
   await p.waitForFunction(id=>network.cb.groups.allowed(id),id);
   await click(p,'.group-indent [data-do=room]');await show(p,'#compose');
  }));
  stage='close the owner page';
  await owner.close();
  for(const p of [b,c])await p.waitForFunction(id=>!network.links.has(id),aId);
  async function post(p,q,text){
   await p.fill('#compose',text);await p.press('#compose','Enter');
   const selector='.history article:has-text("'+text+'")';
   await show(q,selector);await show(p,selector);
   for(const side of [p,q])assert.equal(await side.locator('#frameLumo '+selector).count(),1);
  }
  async function exchange(label,first,second){
   stage=label+' Windows to Android';
   await post(b,c,first);
   stage=label+' Android to Windows';
   await post(c,b,second);
   assert(owner.isClosed());
   for(const [p,id] of [[b,cId],[c,bId]]){
    const status=await p.evaluate(({id,owner})=>({...groupTest,contact:!!groupTestNetwork.book.contacts[id],
     direct:groupTestNetwork.groupLink(id)?.dc.readyState==='open',
     ownerConnected:groupTestNetwork.links.has(owner),voice:voice.busy()}),{id,owner:aId});
    assert(status.sent&&status.received&&status.direct&&!status.ownerConnected&&!status.contact&&!status.voice&&!status.privatePackets);
   }
   assert.deepEqual(await c.evaluate(()=>testPushOps),[]);
   assert.equal(external,0);assert.deepEqual(errors,[]);
   console.log('PASS '+label+' Windows and Android exchange group messages, no owner, friendship, DM, call, push or external HTTP');
  }
  const first='Первый обмен без владельца',second='Ответ без владельца';
  await exchange('after owner closes',first,second);

  // Neither page can reuse the group's original WebRTC connection. Keep
  // both ephemeral storage contexts but start two fresh app instances.
  stage='simultaneous reload without the group owner';
  await Promise.all([b.reload(),c.reload()]);
  stage='restore local profiles, membership and committed history';
  await Promise.all([[b,bId,cId],[c,cId,bId]].map(async ([p,self,peer])=>{
   await p.waitForFunction(id=>window.groupTestNetwork?.online&&groupTestNetwork.me.id===id,self);
   await p.locator('#frameLumo .my-face').first().waitFor({state:'attached'});
   await groupTab(p);
   await show(p,'.group-indent .channel-section.text');
   await click(p,'.group-indent [data-do=room]');await show(p,'#compose');
   await p.waitForFunction(id=>groupTestNetwork.cb.groups.allowed(id),peer);
   for(const text of [first,second])await show(p,'.history article:has-text("'+text+'")');
   p.setDefaultTimeout(50000);
  }));
  await exchange('after simultaneous reload','Новая реплика с ПК','Новая реплика с телефона');
 }catch(error){
  console.error('Failed at',stage);
  for(const [i,p] of all.entries())if(!p.isClosed())console.error('Client',i,await p.evaluate(()=>({
   counters:window.groupTest,links:window.groupTestNetwork?.links.size,views:window.groupTestNetwork?.groupViews.size,
   contacts:Object.keys(window.groupTestNetwork?.book.contacts||{}).length,
   dialog:document.getElementById('frameLumo')?.shadowRoot?.querySelector('#dialog[open]')?.innerText.slice(0,120)
  })).catch(()=>null));
  throw error;
 }finally{await browser.close();server.close();}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
