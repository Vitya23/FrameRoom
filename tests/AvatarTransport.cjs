'use strict';
// Two fresh, isolated profiles with offline discovery and native ports.
// Real authenticated WebRTC links. No TURN, Mesh, push or account service.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
const {confirmFriend}=require('./StudioRoutes.cjs');

function observe(){
 localStorage.setItem('frameroom.calls.setup.1.done','1');
 addEventListener('DOMContentLoaded',()=>{
  const paths=FrameFriendPaths;
  window.FrameFriendPaths={...paths,create(opts){
   window.meshCard=opts.card;
   window.myCard=opts.profile;
   return paths.create(opts);
  }};
  const open=createFrameLumo;
  window.createFrameLumo=api=>{
   window.api=api;
   return open(api);
  };
  const proto=FrameFriendNetwork.prototype,original=proto.channel;
  proto.channel=function(...args){window.net=this;return original.apply(this,args);};
 });
}
async function check(){
 const {participant,server,browser,errors}=await openClients();
 const q=(p,selector)=>p.locator('#frameLumo '+selector).first();
 const act=(p,k)=>q(p,'[data-do="'+k+'"]:visible').click();
 const setup=async(mobile,name)=>{
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?process.env.FR_FULL_WEB:undefined});
  p.setDefaultTimeout(30000);await p.addInitScript(guest,mobile);await p.addInitScript(observe);await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);await act(p,'saveIdentity');
  await q(p,'.my-face .online').waitFor();await q(p,'.navlist [data-val=friends]').click();
  await p.evaluate(()=>{
   window.port=api.avatars.direct;window.events=[];
   port.subscribe((uid,type,data,token)=>events.push({uid,type,data,token}));
  });
  return p;
 };
 try{
  const [pc,phone]=await Promise.all([setup(false,'Мир'),setup(true,'Ася')]);
  await act(phone,'addfriend');await phone.fill('#newName',await pc.textContent('#codeText'));await act(phone,'saveName');
  await q(pc,'[data-val=sent]').click();await act(pc,'approveFriend');
  for(const p of [pc,phone])assert(await p.evaluate(()=>port.peers().length===0&&!events.some(e=>e.type==='open')));
  await confirmFriend(pc);
  for(const p of [pc,phone]){
   await p.waitForFunction(()=>port.peers().length===1);
   await p.evaluate(()=>{
    window.uid=port.peers()[0];window.link=net.links.get(uid);window.token=port.session(uid);
   });
   assert(await p.evaluate(()=>port.friend(uid)&&!!token&&events.some(e=>e.type==='open'&&e.token===token)));
   assert(await p.evaluate(()=>port.send(uid,{kind:'sample',part:'x'.repeat(14500)},token)));
  }
  for(const p of [pc,phone]){
   await p.waitForFunction(()=>events.some(e=>e.type==='message'&&e.data.kind==='sample'&&e.data.part.length===14500&&e.token===token));
   assert(await p.evaluate(()=>!port.send(uid,{kind:'x'},{})&&!port.send(uid,{kind:'x'})&&
     !port.send(uid,{part:'x'.repeat(16384)},token)&&!port.send(uid,{part:'я'.repeat(9500)},token)&&
     !port.send(uid,{part:{}},token)&&!port.send(uid,{part:[0]},token)));
  }
  console.log('PASS Windows and Android direct-only in both directions, no unauthorised friend, packet and session bounds');
  // Reject an oversized message sent by a modified friend. The link stays alive.
  assert(await pc.evaluate(()=>link.send({op:'portraitHD',data:{kind:'oversize',bytes:'x'.repeat(18000)}})));
  assert(await pc.evaluate(()=>port.send(uid,{kind:'after'},token)));
  await phone.waitForFunction(()=>events.some(e=>e.data?.kind==='after'));
  assert(await phone.evaluate(()=>!events.some(e=>e.data?.kind==='oversize')));
  assert(await pc.evaluate(()=>{
   const reject=()=>!port.session(uid)&&!port.send(uid,{kind:'x'},token)&&!port.peers().length;
   const ice=link.pc.sctp.transport.iceTransport;
   Object.defineProperty(link.dc,'bufferedAmount',{configurable:true,value:65536});
   const busy=!port.send(uid,{kind:'x'},token);delete link.dc.bufferedAmount;
   Object.defineProperty(ice,'getSelectedCandidatePair',{configurable:true,value:()=>({local:{type:'host'},remote:{type:'relay'}})});
   const turn=reject();ice.dispatchEvent(new Event('selectedcandidatepairchange'));
   Object.defineProperty(ice,'getSelectedCandidatePair',{configurable:true,value:()=>null});
   const unknown=reject();delete ice.getSelectedCandidatePair;
   net.refresh();const fresh=port.session(uid)!==token&&!port.send(uid,{kind:'x'},token);
   link.hd=false;
   const legacy=reject();link.hd=true;
   const friend=book().contacts[uid];friend.handset=true;
   const handset=reject();delete friend.handset;
   const alt={...link,secondary:!link.secondary},prior=port.session(uid);
   net.links.set(uid,alt);net.cb.portraits.change(uid);
   const swapped=!!port.session(uid)&&port.session(uid)!==prior&&!port.send(uid,{kind:'x'},prior);
   net.cb.portraits.receive(uid,link,{kind:'old'});
   net.links.set(uid,link);net.cb.portraits.change(uid);
   const standby=!events.some(e=>e.data?.kind==='old')&&!port.send(uid,{kind:'x'},prior);
   const contact=book().contacts[uid];
   book().contacts[uid]={state:'blocked'};
   const blocked=reject()&&!port.friend(uid);
   book().contacts[uid]=contact;
   net.links.delete(uid);
   const mesh=reject();
   net.links.set(uid,link);
   return busy&&turn&&unknown&&fresh&&legacy&&handset&&swapped&&standby&&blocked&&mesh;
  }));
  console.log('PASS old/unknown path, paired installation switch, blocked, Mesh-only, TURN and backpressure');
  await pc.evaluate(()=>api.setPresence('invisible'));
  for(const p of [pc,phone])await p.waitForFunction(()=>!port.peers().length);
  await pc.evaluate(()=>api.setPresence('online'));
  for(const p of [pc,phone])await p.waitForFunction(()=>port.peers().length===1);
  assert(await pc.evaluate(()=>events.some(e=>e.type==='close')&&port.session(uid)!==token));
  assert(await phone.evaluate(()=>port.withdrawn(uid)&&events.some(e=>e.type==='withdraw')));
  // A Mesh reconnect can enqueue a public snapshot just before a user
  // edits the avatar. Replay it only after the newer WebRTC greeting, in
  // both directions of the consent switch. No extra account writes.
  const stale=await phone.evaluate(()=>{
   window.syncBefore=JSON.stringify(book().accountVersions);
   return myCard(uid);
  });
  const moving=await phone.evaluate(()=>{
   const make=(w,h)=>{
    const c=document.createElement('canvas');c.width=w;c.height=h;
    const g=c.getContext('2d',{alpha:false});
    g.fillStyle='#102043';g.fillRect(0,0,w,h);
    for(let x=0;x<w;x+=h){
     g.fillStyle='#54dd85';g.fillRect(x+Math.round(x/h)*6+10,16,32,32);
    }
    // Chromium may add an ICC profile. Only the synthetic VP8 payload
    // belongs in the compact friend card.
    const bytes=Uint8Array.from(atob(c.toDataURL('image/webp',.85).split(',')[1]),ch=>ch.charCodeAt(0));
    const view=new DataView(bytes.buffer);
    for(let i=12;i+8<=bytes.length;){
     const size=view.getUint32(i+4,true),end=i+8+size+(size%2);
     if(view.getUint32(i)===0x56503820){
      const minimal=new Uint8Array(12+end-i);
      minimal.set(bytes.subarray(0,12));minimal.set(bytes.subarray(i,end),12);
      new DataView(minimal.buffer).setUint32(4,minimal.length-8,true);
      return btoa(String.fromCharCode(...minimal));
     }
     i=end;
    }
    throw Error('synthetic VP8 frame');
   };
   const art={motion:make(768,96),ms:1200,banner:'',effect:'none'};
   if(!api.rename(book().name,book().face,make(128,128),art))throw Error('public card');
   return myCard(uid);
  });
  await pc.waitForFunction(()=>!!api.avatars.art(uid)?.motion);
  assert(await pc.evaluate(card=>{
   meshCard(uid,{...card,op:'friendCard'});
   return !port.withdrawn(uid)&&!!api.avatars.art(uid)?.motion;
  },stale));
  assert(await phone.evaluate(()=>api.rename(book().name,book().face,null)));
  await pc.waitForFunction(()=>port.withdrawn(uid)&&!api.avatars.art(uid)?.motion);
  assert(await pc.evaluate(async card=>{
   meshCard(uid,{...card,op:'friendCard'});
   await new Promise(done=>setTimeout(done,300));
   return port.withdrawn(uid)&&!api.avatars.art(uid)?.motion&&!api.avatars.get(uid);
  },moving));
  assert(await phone.evaluate(()=>JSON.stringify(book().accountVersions)===syncBefore));
  console.log('PASS delayed Mesh snapshots cannot roll back a newer WebRTC edit or restore revoked motion');
  assert(await pc.evaluate(()=>link.send({op:'remove'})));
  await phone.waitForFunction(()=>!port.friend(uid)&&!port.session(uid)&&events.at(-1).type==='withdraw');
  console.log('PASS invisible mode, resumed direct transport and explicit withdrawal even after an empty profile');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();server.close();}
}
check().catch(err=>{console.error(err);process.exitCode=1;});
