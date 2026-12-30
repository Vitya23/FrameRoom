// Offline-only sustained client-to-client exercise, invoked by PushFull.
'use strict';
const assert=require('node:assert/strict');
const {setTimeout:wait}=require('node:timers/promises');
const {direct}=require('./StudioRoutes.cjs');
const stats=a=>{
 const s=[...a].sort((x,y)=>x-y);
 return [s[Math.floor(s.length/2)],s[Math.ceil(.95*s.length)-1],s.at(-1)];
};
function inspectLoad(){
 addEventListener('DOMContentLoaded',()=>{
  const events=window.loadTrace=[];
  const note=s=>{events.push(Math.round(performance.now())+' '+s);if(events.length>32)events.shift();};
  for(const [proto,names] of [[RTCPeerConnection.prototype,['addIceCandidate','setLocalDescription','setRemoteDescription']],[RTCRtpSender.prototype,['setParameters','replaceTrack']]]){
   for(const key of names){
    const fn=proto[key];proto[key]=function(...args){
     const ret=fn.apply(this,args);
     ret?.catch?.(e=>note(key+' '+e.name));return ret;
    };
   }
  }
  const security=window.FrameCallSecurity;
  window.FrameCallSecurity={...security,async verifyMedia(...args){
   try{return await security.verifyMedia(...args);}
   catch(e){
    const states=args[0].getTransceivers().map(t=>t.sender.transport?.state);
    note('media check '+e.name+' '+states.join('/'));throw e;
   }
  }};
  const start=window.createFrameVoice;
  window.createFrameVoice=api=>{
   const original=api.send;
   api.send=(id,m,...args)=>{
    if(['end','leave','handoff'].includes(m.type))note(m.type+' '+new Error().stack.split('\n').slice(2,6).map(l=>l.trim().split(' (')[0]).join(' '));
    return original(id,m,...args);
   };
   const voice=window.loadVoice=start(api);
   return voice;
  };
  const original=window.RTCPeerConnection;
  window.RTCPeerConnection=class extends original{
   constructor(...args){
    super(...args);
    this.addEventListener('connectionstatechange',()=>note(this.connectionState));
    this.addEventListener('iceconnectionstatechange',()=>note('ICE '+this.iceConnectionState));
   }
  };
 });
}
async function calls(pages,count,{q,click,modal,verifyAudio}){
 const dates=[0,0],rings=[],audio=[],ids=new Set();
 const toolbar=':is(.stageDock,.phActions) [data-do=leave]:visible';
 for(let i=0;i<count;i++){
  const pair=i%2,[a,b]=[pages[pair],pages[1-pair]];
  await Promise.all(pages.map(direct));
  // Respect the app's real 2.5 s invitation cooldown on each recipient.
  await wait(Math.max(0,dates[pair]+2650-Date.now()));
  const lose=i%10===4;
  await a.evaluate(drop=>{observed.loss=drop?{ring:1}:null;observed.trace=[];},lose);
  const start=Date.now();await click(a,'.topbar [data-do=join]');
  await q(b,'#dialog[open] [data-do=accept]').waitFor();dates[pair]=Date.now();
  const ring=dates[pair]-start,accepted=Date.now();
  await modal(b,'accept');
  try{await verifyAudio([a,b]);}catch(e){
   console.log('Media failure on call',i+1);
   for(const p of pages)console.log(await p.evaluate(()=>({
    trace:loadTrace.slice(-12),sources:fixture.noise.map(n=>[n.ctx.state,n.track.readyState]),
    pcs:fixture.pcs.filter(p=>p.connectionState!=='closed').map(p=>[p.connectionState,...p.getSenders().map(s=>s.track?.readyState)])
   })));
   throw e;
  }
  const sound=Date.now()-accepted;
  const id=await a.evaluate(()=>observed.voice.filter(v=>v[0]==='ring').at(-1)?.[1]);
  assert(id&&!ids.has(id));ids.add(id);
  assert.equal(await b.evaluate(id=>observed.voice.filter(v=>v[0]==='accept'&&v[1]===id).length,id),1);
  if(lose)assert(await a.evaluate(id=>observed.trace.length===2&&observed.trace.every(t=>t.id===id),id));
  rings.push(ring);audio.push(sound);
  await click(b,toolbar);await modal(b,'mediaHang');
  await Promise.all(pages.map(p=>q(p,toolbar).waitFor({state:'hidden'})));
  await Promise.all(pages.map(p=>p.waitForFunction(()=>!fixture.pcs.some(pc=>pc.getTransceivers().length&&pc.connectionState==='connected'))));
  // The browser harness owns the synthetic sound generators. Only release
  // them after the client has actually stopped every capture track.
  await Promise.all(pages.map(async p=>{
   await p.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
   await p.evaluate(async()=>{
    for(const n of fixture.noise.splice(0)){n.src.stop();await n.ctx.close();}
    fixture.pcs=fixture.pcs.filter(pc=>pc.connectionState!=='closed');
   });
  }));
  if(i%10===9)console.log('Completed calls',i+1);
 }
 return {calls:ids.size,ringMs:stats(rings),audioMs:stats(audio)};
}
async function messages(pages,n){
 await Promise.all(pages.map(direct));
 pages[0].on('console',msg=>{if(/^FR-load( \d+)+$/.test(msg.text()))console.log(msg.text());});
 for(const p of pages)await p.evaluate(()=>{
  observed.loss=null;observed.batch={};observed.seen={};observed.lost=0;observed.batches=0;
 });
 // Type through the regular composer on both sides. Check the actual
 // history at the end, including identical tags delivered more than once.
 const results=await Promise.all(pages.map((p,index)=>p.evaluate(async({n,index})=>{
  const root=document.getElementById('frameLumo').shadowRoot;
  const field=()=>root.querySelector('#compose');
  const sleep=ms=>new Promise(ok=>setTimeout(ok,ms));
  for(let i=0;i<n;i++){
   const value='FR-load-'+index+'-'+i;
   const input=field();
   if(!input||input.value)throw Error('composer not ready at '+i);
   observed.batch[value]={at:Date.now()};
   input.value=value;
   input.dispatchEvent(new InputEvent('input',{bubbles:true,composed:true,data:value}));
   input.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,composed:true,cancelable:true,key:'Enter',code:'Enter'}));
   const end=Date.now()+12000;
   while(field()?.value!==''){
    if(Date.now()>end)throw Error('composer timeout at '+i);
    await sleep(5);
   }
   if(i%25===24)await sleep(50);
   if(i%50===49&&index===0)console.debug('FR-load',i+1,root.querySelectorAll('.entry.msg').length,
    Object.keys(observed.seen).length,observed.batches,Date.now()-observed.batch['FR-load-0-0'].at);
  }
  return Object.keys(observed.batch).length;
 },{n,index})));
 assert.deepEqual(results,[n,n]);
 const latencies=[];let losses=0,frames=0;
 for(let i=0;i<2;i++){
  const p=pages[i];
  await p.waitForFunction(n=>{
   const root=document.getElementById('frameLumo').shadowRoot;
   return root.querySelectorAll('.entry.msg .body-text').length>=2*n&&
     root.querySelectorAll('.msg-state.delivered,.msg-state.read').length>=n;
  },n,{timeout:90000}).catch(async error=>{
   for(const tab of pages)console.log('Delivery status',await tab.evaluate(()=>{
    const root=document.getElementById('frameLumo').shadowRoot;
    return {shown:root.querySelectorAll('.entry.msg .body-text').length,
     confirmed:root.querySelectorAll('.msg-state.read,.msg-state.delivered').length,
     sent:Object.values(observed.batch).filter(v=>v.tag).length,saved:Object.keys(observed.seen).length,
     frames:observed.batches,dropped:observed.lost,health:window.netTest?.quality};
   }));
   throw error;
  });
  const {rows,batch,lost,batches}=await p.evaluate(()=>({
   rows:[...document.getElementById('frameLumo').shadowRoot.querySelectorAll('.entry.msg .body-text')].map(e=>e.textContent),
   batch:observed.batch,lost:observed.lost,batches:observed.batches
  }));
  assert.equal(rows.length,2*n);losses+=lost;frames+=batches;
  for(let side=0;side<2;side++){
   const prefix='FR-load-'+side+'-';
   assert.deepEqual(rows.filter(v=>v.startsWith(prefix)),Array.from({length:n},(_,j)=>prefix+j));
  }
  const seen=await pages[1-i].evaluate(()=>observed.seen);
  for(const item of Object.values(batch)){
   assert(item.tag&&seen[item.tag],'missing durable acknowledgement');
   latencies.push(seen[item.tag]-item.at);
  }
 }
 assert.equal(losses,2*Math.ceil((n-7)/97));
 assert(frames>0,'missing negotiated batches');
 return {messages:latencies.length,losses,frames,ackMs:stats(latencies)};
}
module.exports=async(pages,fixture)=>{
 const short=process.argv.includes('--trial');
 const voice=process.argv.includes('--messages-only')?{}:await calls(pages,short?3:50,fixture);
 console.log('Voice results',JSON.stringify(voice));
 const chat=await messages(pages,short?30:250);
 return {...voice,...chat};
};
module.exports.inspectLoad=inspectLoad;
