// Local state-machine checks. No browser, media devices, network or real RTC.
'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const source=['call-security','voice-health','voice'].map(name=>require('node:fs').readFileSync(require.resolve('../app/stream/'+name+'.js'),'utf8')).join('\n');
const {createHash}=require('node:crypto');
const hash=data=>createHash('sha256').update(data).digest();
const leaf=Buffer.from('test certificate'),fingerprint=hash(leaf).toString('hex').match(/../g).join(':');
const ids=['a','b','c','d'].map(c=>c.repeat(32)),[A,B,C,outside]=ids;
const sdp='a=fingerprint:sha-256 '+fingerprint+'\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=rtpmap:111 opus/48000/2\r\na=sendrecv\r\n';
const av=sdp+'m=video 9 UDP/TLS/RTP/SAVPF 96\r\na=rtpmap:96 VP8/90000\r\na=sendrecv\r\n';
class VideoStream {
  constructor(tracks=[{kind:'video',readyState:'live',stop(){this.readyState='ended';}}]){this.tracks=tracks;}
  getVideoTracks(){return this.tracks.filter(t=>t.kind==='video');}
  getTracks(){return this.tracks;}
}
let now=10000,serial=0;
const token=()=>(++serial).toString(16).padStart(32,'0');
const queue=[],sent=[],clients=new Map(),timers=new Map();
function participant(id){
  const p={id,blocked:new Set(),screens:[],contacts:new Set([A,B,C].filter(peer=>peer!==id)),enabled:0,pcs:[]};
  clients.set(id,p);
  class Audio {
    settings={};mic=null;muted=true;deaf=false;
    constructor(callbacks){this.callbacks=callbacks;}
    enable(on){
      if(on)++p.enabled;
      this.local=this.mic=p.mic=on?{kind:'audio',enabled:!this.deaf}:null;
      this.muted=!this.mic?.enabled;
      if(!this.closed){this.callbacks.track(this.mic);this.callbacks.changed();}
    }
    deafen(on){
      this.deaf=on;this.muted=on||!this.mic;
      if(this.mic)this.mic.enabled=!on;
      this.callbacks.changed();
    }
    close(){this.closed=true;this.enable(false);}
    resume(){} remove(){}
  }
  class RTC {
    constructor(){
      p.pcs.push(this);
      this.transport=Object.assign(new EventTarget(),{state:p.pendingTransport?'connecting':'connected',getRemoteCertificates:()=>[p.certificate||leaf]});
    }
    addTransceiver(kind){
      if(kind!=='audio')assert(p.video&&kind==='video');
      const tx={receiver:{track:{kind,stop(){this.stopped=true;}}},sender:{
        async replaceTrack(t){this.track=t;if(t)this.attached=true;},getParameters:()=>({})}};
      tx.currentDirection='sendrecv';tx.receiver.transport=tx.sender.transport=this.transport;
      if(kind==='audio')this.tx=tx;else this.camera=tx;
      return tx;
    }
    getTransceivers(){return [this.tx,this.camera].filter(Boolean);}
    async createOffer(){return {type:'offer',sdp:this.camera?av:sdp};}
    async createAnswer(){return {type:'answer',sdp:this.camera?av:sdp};}
    async setLocalDescription(desc){this.localDescription=desc;this.check();}
    async setRemoteDescription(desc){
      if(desc.sdp!==sdp&&(!p.video||desc.sdp!==av))p.unexpected=true;
      if(!this.tx)this.addTransceiver('audio');
      if(desc.sdp===av){
        if(!this.camera)this.addTransceiver('video');
        this.ontrack({track:this.camera.receiver.track});
      }
      this.remoteDescription=desc;this.check();
    }
    check(){
      if(!this.localDescription||!this.remoteDescription)return;
      this.connectionState='connected';this.onconnectionstatechange();
    }
    close(){this.closed=true;}
  }
  const page={
    addEventListener(){},FrameVoiceAudio:Audio,RTCPeerConnection:RTC,MediaStream:VideoStream,
    RTCRtpReceiver:{getCapabilities:()=>null},AbortController,TextEncoder,
    crypto:{randomUUID:token,subtle:{digest:async(alg,data)=>{assert.equal(alg,'SHA-256');return hash(data);}}},Date:{now:()=>now},
    setTimeout:(fn,ms)=>{timers.set(fn,ms);return fn;},clearTimeout:fn=>timers.delete(fn),
    createVoiceUI(actions){
      p.ui=actions;return {open(){},destroy(){},draw:model=>{p.view=model;}};
    }
  };
  page.window=page;
  vm.runInNewContext(source,page);
  const person=id=>({id,name:id[0],online:true});
  p.voice=page.createFrameVoice(p.api={
    self:()=>person(id),friends:()=>[...p.contacts].map(person),
    friend:peer=>p.contacts.has(peer)?person(peer):null,
    online:peer=>clients.has(peer),permitted:peer=>!p.blocked.has(peer),
    release(){},dial(){},receiveScreen:(from,sid,msg)=>p.screens.push({from,sid,msg}),
    allowed:()=>true,config:()=>({}),screen:()=>false,sharing:()=>!!p.sharing,canShare:()=>true,
    stopShare:()=>{p.sharing=false;},
    flash(message){p.flash=message;},draw:()=>p.voice.refresh(),
    send(to,m){const packet={from:id,to,m};sent.push(packet);queue.push(packet);return true;}
  });
  p.voice.refresh();
  return p;
}
const [a,b,c]=[A,B,C].map(participant);
async function flush(){
  for(let pass=0;pass<20;pass++){
    await new Promise(resolve=>setImmediate(resolve));
    if(!queue.length)return;
    for(const {from,to,m} of queue.splice(0)){
      const dest=clients.get(to);
      if(m.type==='offer'){
        // Same valid sender, session and pair key. Neither a video-only
        // offer nor an extra video section may reach setRemoteDescription.
        const video='m=video 9 UDP/TLS/RTP/SAVPF 96\r\n';
        for(const body of [video,sdp+video,av+video,m.sdp===av?sdp:av,m.sdp.slice(m.sdp.indexOf('m=')),
          m.sdp.replace(fingerprint,'00:11'),m.sdp.replace('SAVPF','AVP'),
          m.sdp+'a=fingerprint:sha-256 '+Array(32).fill('11').join(':')+'\r\n'])
          dest.voice.receive(from,{...m,sdp:body});
      }
      dest.voice.receive(from,m,clients.get(from)?.deliverySlot);
    }
  }
  throw Error('Voice signaling did not settle');
}
const last=(from,to,type)=>sent.findLast(p=>p.from===from&&p.to===to&&p.m.type===type).m;
const active=(p,n)=>assert.equal(p.view.call?.peers.filter(peer=>peer.phase==='active').length,n);
function sending(p,track,n){
  const current=p.pcs.filter(pc=>!pc.closed);
  assert.equal(current.length,n);
  assert.equal(p.mic??null,track);
  for(const pc of current)assert.equal(pc.tx.sender.track,track);
}
async function run(){
  for(const type of ['ring','channel','members','mic','accept'])
    b.voice.receive(outside,{sid:token(),type,nonce:token(),title:'Other',count:1});
  b.voice.open(outside);
  assert(!b.voice.busy());assert.equal(b.voice.state().channels.length,0);assert.equal(sent.length,0);

  const wake=token(),expires=now+1300;
  assert(a.ui.call([B],'',false,'',true,false,wake,expires));
  const firstInvite=last(A,B,'ring');
  assert.equal(firstInvite.sid,wake);assert.equal(firstInvite.until,expires);
  assert(!a.view.call.peers[0].ringing);
  a.voice.receive(B,{type:'ringing',sid:wake,nonce:token()});assert(!a.view.call.peers[0].ringing);
  await flush();assert(a.view.call.peers[0].ringing);assert.equal(b.view.incoming.until,expires);
  now=expires+1;
  b.ui.accept();await flush();assert(!b.voice.busy()&&!a.voice.busy());
  assert(!a.ui.call([B],'',false,'',true,false,wake,expires));
  now+=3000;
  const cancelled=token(),invite={...firstInvite,sid:cancelled,until:now+30000};
  b.voice.cancelInvite(A,cancelled);b.voice.receive(A,invite);assert(!b.voice.busy());
  console.log('PASS one invitation lifetime, authenticated ringing, expiry, cancellation before late direct ring');
  // Replace a verified control link before the first ring and again
  // during an explicit answer. No new microphone action or SID.
  let path={readyState:'open'};
  for(const client of [a,b]){
    client.api.control=(_id,slot)=>slot===false?path:undefined;client.api.slot=()=>false;
  }
  const repair=()=>{
    const found=[...timers].filter(([,ms])=>ms===600);
    assert.equal(found.length,1);return found[0][0];
  };
  const same=token(),deadline=now+19000;
  assert(a.ui.call([B],'',false,'',true,false,same,deadline,false));
  const stale=repair();
  const dropped=queue.shift().m;path=null;a.voice.gone(B,true);a.voice.linkReady(B);
  assert(a.voice.busy()&&!queue.length);
  path={readyState:'open'};a.voice.linkReady(B);a.voice.linkReady(B);
  stale();assert(!timers.has(stale));
  assert.equal(queue.length,1);const resumed=queue.shift().m;
  assert.deepEqual(resumed,dropped);assert.equal(resumed.sid,same);
  b.voice.receive(A,resumed,false);const original=b.view.incoming;
  assert.equal(original.until,deadline);
  const lostAck=queue.shift().m;assert.equal(lostAck.type,'ringing');
  const again=repair();timers.delete(again);again();
  assert.equal(queue.length,1);
  const retried=queue.shift().m;assert.deepEqual(retried,resumed);
  b.voice.receive(A,retried,false);assert.equal(b.view.incoming,original);
  const actualAck=queue.shift().m;assert.deepEqual(actualAck,lostAck);
  a.voice.receive(B,actualAck,false);assert(!queue.length);
  assert(![...timers.values()].includes(600),'only one replay for a lost ring acknowledgement');
  path=null;a.voice.gone(B,true);b.voice.gone(A,true);
  assert(b.voice.busy());path={readyState:'open'};a.voice.linkReady(B);b.voice.linkReady(A);
  b.voice.receive(A,queue.shift().m,false);assert.equal(b.view.incoming.sid,same);
  assert.equal(b.view.incoming.until,deadline);a.voice.receive(B,queue.shift().m,false);
  assert(b.ui.accept(false));const answer=queue.shift().m;
  path=null;b.voice.gone(A,true);path={readyState:'open'};b.voice.linkReady(A);
  assert.deepEqual(queue.shift().m,answer);
  const lateAnswer=repair();
  a.ui.hangup();b.voice.receive(A,queue.shift().m,false);
  assert(!a.voice.busy()&&!b.voice.busy());assert.equal(b.enabled,0);
  now+=3000;
  assert(a.ui.call([B],'',false,'',true,false,token(),now+19000,false));
  const offline=queue.shift().m;
  lateAnswer();assert(!queue.length&&!timers.has(lateAnswer),'an old answer cannot cross into a new call');
  const acked=repair();
  b.voice.receive(A,offline,false);a.voice.receive(B,queue.shift().m,false);
  timers.delete(acked);acked();assert(!queue.length,'acknowledged invitations must stay quiet');
  path=null;a.voice.gone(B,true);b.voice.gone(A,true);a.ui.hangup();
  assert(!queue.length);path={readyState:'open'};a.voice.linkReady(B);
  const end=queue.shift().m;assert.equal(end.type,'end');assert.equal(end.sid,offline.sid);
  b.voice.receive(A,end,false);b.voice.receive(A,offline,false);
  assert(!b.voice.busy()&&!a.voice.busy()&&!queue.length);
  for(const client of [a,b]){delete client.api.control;delete client.api.slot;}
  now+=3000;
  console.log('PASS lost invitation and answer replay on the same slot, no duplicate ring, offline cancellation');
  a.voice.open(B);await flush();assert.equal(b.view.incoming.id,A);
  const old=last(A,B,'ring');
  b.ui.decline();await flush();assert(!a.voice.busy()&&!b.voice.busy());
  now+=3000;b.voice.receive(A,old);assert(!b.voice.busy(),'Decline is terminal');
  a.voice.open(B);await flush();
  const {sid}=last(A,B,'ring');assert.notEqual(sid,old.sid);
  b.voice.receive(A,{type:'end',sid:old.sid});assert(b.view.incoming);
  a.voice.receive(B,{type:'accept',sid,nonce:old.nonce});
  assert(!sent.some(p=>p.m.sid===sid&&p.m.type==='check'));
  b.ui.accept();
  b.voice.receive(A,{type:'members',sid,list:[{id:A,key:token()}]});
  assert(!sent.some(p=>p.m.sid===sid&&p.m.type==='ready'));
  await flush();
  for(const type of ['accept','check','confirm','members','offer','answer'])
    assert(sent.some(p=>p.m.sid===sid&&p.m.type===type),type);
  active(a,1);active(b,1);
  const key=last(A,B,'ready').key;
  for(const type of ['mic','enable','hold','status','configure','accept'])
    b.voice.receive(A,{type,sid,key,on:true,muted:false,deaf:false});
  b.voice.receive(C,{type:'end',sid});b.voice.receive(A,{type:'end',sid:old.sid});
  active(b,1);assert.equal(a.enabled+b.enabled+c.enabled,0);
  a.ui.mic(true);b.ui.mic(true);b.ui.deafen(true);
  const first=a.mic,second=b.mic;
  assert(first.enabled&&!second.enabled);
  a.ui.invite([C]);await flush();
  // An invitation alone gives Charlie neither a connection nor a track.
  sending(a,first,1);sending(b,second,1);sending(c,null,0);
  assert(!sent.some(p=>p.to===C&&p.m.type==='members'));
  c.ui.accept();await flush();
  assert.deepEqual(Array.from(last(A,C,'check').others),[B]);
  assert.equal(last(C,A,'confirm').ok,true);
  for(const p of clients.values())active(p,2);
  // The existing inputs survive admission. Deafen still gates all senders,
  // and Charlie has not explicitly enabled a microphone.
  sending(a,first,2);sending(b,second,2);sending(c,null,2);
  assert(first.enabled&&!second.enabled&&b.view.deaf&&b.view.muted);
  assert.equal(last(A,C,'status').muted,false);
  assert.equal(last(B,C,'status').deaf,true);
  assert.equal(last(C,A,'status').muted,true);
  // The departing guest's data channel closes before the updated roster.
  b.voice.gone(C);active(b,1);sending(b,second,1);
  assert(!b.voice.member(sid,C)&&b.voice.member(sid,A));
  c.ui.hangup();await flush();active(a,1);active(b,1);assert(!c.voice.busy());
  sending(a,first,1);sending(b,second,1);assert(b.view.deaf&&!second.enabled);
  b.ui.deafen(false);await flush();assert(second.enabled&&!last(B,A,'status').muted);
  b.voice.receive(A,{type:'members',sid,list:[{id:A,key},{id:A,key:token()}]});
  await flush();assert(!a.voice.busy()&&!b.voice.busy());

  now+=3000;sent.length=0;
  a.voice.room({id:'private',name:'Private',voice:true,open:false});await flush();
  assert(!sent.some(p=>p.m.type==='channel'));
  a.ui.invite([B]);await flush();
  const restricted=last(A,B,'ring').sid;
  a.voice.receive(C,{type:'join',sid:restricted});
  assert(!sent.some(p=>p.to===C));assert.equal(a.view.call.peers.length,1);
  b.ui.accept();await flush();active(a,1);active(b,1);
  a.ui.hangup();await flush();active(b,0);assert(b.view.call.owner);
  b.ui.hangup();await flush();assert(!b.voice.busy());

  a.voice.room({id:'public',name:'Public',voice:true,open:true});await flush();
  assert.equal(b.voice.state().channels.length,1);
  b.voice.receive(A,{type:'offline',sid:restricted});assert.equal(b.voice.state().channels.length,1);
  a.ui.mic(true);const roomTrack=a.mic;
  b.voice.join(A);await flush();active(a,1);active(b,1);
  sending(a,roomTrack,1);sending(b,null,1);assert(roomTrack.enabled);
  c.contacts.delete(B);b.contacts.delete(C);
  c.blocked.add(B);
  c.voice.join(A);await flush();assert.equal(last(C,A,'confirm').ok,false);
  active(a,1);active(b,1);assert(!c.voice.busy());
  sending(a,roomTrack,1);sending(c,null,0);assert(roomTrack.enabled);
  c.blocked.clear();
  const fromHost=b.pcs.find(pc=>!pc.closed);
  c.voice.join(A);await flush();active(a,2);active(b,2);active(c,2);
  assert(!b.contacts.has(C)&&!c.contacts.has(B));
  const roomSid=b.voice.scope().sid,guestKey=last(B,C,'ready').key;
  assert(b.voice.member(roomSid,C)&&c.voice.member(roomSid,B));
  assert(!c.voice.screen(restricted,B,{op:'room'}));
  b.voice.receive(C,{type:'screen',sid:roomSid,key:token(),packet:{op:'room'}});
  assert.equal(b.screens.length,0);
  assert(c.voice.screen(roomSid,B,{op:'room'}));await flush();assert.equal(b.screens.length,1);
  fromHost.connectionState='failed';fromHost.onconnectionstatechange();
  active(b,1);assert(b.voice.member(roomSid,C));
  a.ui.hangup();await flush();
  active(b,1);active(c,1);assert(b.view.call.owner&&!c.view.call.owner);
  assert.equal(c.voice.scope().sid,roomSid);assert(!c.voice.member(roomSid,A));
  assert(!a.voice.state().channels.length&&!b.voice.state().channels.length&&!c.voice.state().channels.length);
  c.voice.receive(A,{sid:roomSid,type:'end'});active(c,1);
  c.voice.receive(B,{sid:roomSid,type:'ring',key:guestKey,nonce:token()});assert(!c.view.incoming);
  const established=c.pcs.filter(pc=>!pc.closed);
  now+=3500;b.ui.invite([A]);await flush();a.ui.accept();await flush();
  active(b,2);active(c,2);active(a,2);assert(!established[0].closed);
  assert.equal(last(B,C,'ready').key,guestKey);
  b.ui.hangup();await flush();active(a,1);active(c,1);assert(a.view.call.owner);
  b.voice.receive(C,{type:'screen',sid:roomSid,key:guestKey,packet:{op:'room'}});
  assert.equal(b.screens.length,1);
  c.ui.hangup();await flush();active(a,0);
  a.ui.hangup();await flush();

  // Four-person personal call, two successive coordinators. Only the
  // original caller knows everybody. No existing guest pair is rebuilt.
  const D=outside,E='e'.repeat(32),d=participant(D),e=participant(E);
  d.contacts=new Set([A]);a.contacts.add(D);e.contacts=new Set([B]);b.contacts.add(E);
  now+=4000;assert(a.ui.call([B,C,D]));await flush();
  for(const guest of [b,c,d])guest.ui.accept();
  await flush();for(const peer of [a,b,c,d])active(peer,3);
  const cd=last(C,D,'ready').key,previousOffers=sent.filter(p=>p.from===C&&p.to===D&&p.m.type==='offer').length;
  a.ui.hangup();await flush();
  for(const peer of [b,c,d])active(peer,2);
  assert(b.view.call.owner);assert(b.ui.invite([E]));await flush();e.ui.accept();await flush();
  for(const peer of [b,c,d,e])active(peer,3);
  assert.equal(last(B,C,'members').list.find(m=>m.id===D).key,null);
  assert.equal(last(C,D,'ready').key,cd);
  assert.equal(sent.filter(p=>p.from===C&&p.to===D&&p.m.type==='offer').length,previousOffers);
  b.ui.hangup();await flush();for(const peer of [c,d,e])active(peer,2);
  assert(c.view.call.owner);
  e.ui.hangup();await flush();active(c,1);active(d,1);
  c.ui.hangup();await flush();assert(!d.voice.busy());

  // Two guests compete for the last seat. Only the winner's friend rings.
  const [host,p,q,r,s,t,u]=Array.from({length:7},(_,i)=>participant(String(i+1).repeat(32)));
  for(const peer of [host,p,q,r,s,t,u])peer.contacts.clear();
  for(const [x,y] of [[host,p],[host,q],[host,r],[host,s],[p,t],[q,t],[q,u],[r,u]]){
    x.contacts.add(y.id);y.contacts.add(x.id);
  }
  host.voice.room({id:'seats',name:'Seats',voice:true,open:false});
  assert(host.ui.invite([p.id,q.id,r.id,s.id]));await flush();
  for(const peer of [p,q,r,s])peer.ui.accept();
  await flush();
  const group=host.voice.scope().sid;
  for(const peer of [host,p,q,r,s]){active(peer,4);assert(peer.view.call.canInvite);}
  p.ui.mic(true);const input=p.mic;
  assert(p.ui.invite([t.id]));assert(q.ui.invite([u.id]));await flush();
  assert.equal(t.view.incoming.id,p.id);assert(!u.voice.busy());
  assert.equal(host.view.call.peers.length,5);assert.equal(q.view.call.peers.length,4);
  for(const peer of [host,p,q,r,s])assert.equal(peer.view.call.free,0);
  assert(!host.voice.member(group,t.id));assert(!host.voice.screen(group,t.id,{op:'room'}));
  const invitation=last(p.id,t.id,'ring');
  const attempt={type:'redeem',sid:group,sponsor:p.id,nonce:invitation.nonce,key:invitation.ticket};
  host.voice.receive(t.id,{...attempt,key:token()});
  host.voice.receive(t.id,{...attempt,sponsor:q.id});
  host.voice.receive(u.id,attempt);
  host.voice.receive(t.id,{type:'screen',sid:group,key:invitation.ticket,packet:{op:'room'}});
  assert(!sent.some(packet=>packet.m.sid===group&&packet.m.type==='check'&&packet.to===t.id));
  assert.equal(host.screens.length,0);sending(p,input,4);
  t.ui.decline();await flush();
  assert.equal(host.view.call.peers.length,4);assert.equal(p.view.call.peers.length,4);
  for(const peer of [host,p,q,r,s])assert.equal(peer.view.call.free,1);

  // Duplicate invitations and late use of a declined ticket do not join
  // the call, even if there is another reservation for the same identity.
  s.ui.hangup();await flush();now+=4000;
  assert(p.ui.invite([t.id]));assert(q.ui.invite([t.id]));await flush();
  assert.equal(t.view.incoming.id,p.id);
  assert(!sent.some(packet=>packet.from===q.id&&packet.to===t.id&&packet.m.type==='ring'));
  host.voice.receive(t.id,attempt);await flush();
  assert.equal(host.view.call.peers.find(peer=>peer.id===t.id).phase,'invited');
  t.ui.accept();await flush();
  for(const peer of [host,p,q,r,t])active(peer,4);
  assert(!host.contacts.has(t.id)&&!t.contacts.has(host.id));
  sending(p,input,4);assert(input.enabled);

  // An unanswered invitation expires on departure of the inviter or
  // coordinator. Already admitted guests, even unrelated ones, remain.
  assert(q.ui.invite([u.id]));await flush();assert.equal(u.view.incoming.id,q.id);
  q.ui.hangup();await flush();assert(!u.voice.busy());active(host,3);
  assert(r.ui.invite([u.id]));await flush();assert.equal(u.view.incoming.id,r.id);
  host.ui.hangup();await flush();assert(!u.voice.busy());
  for(const peer of [p,r,t]){active(peer,2);assert.equal(peer.view.call.free,3);}
  assert(p.view.call.owner);assert(!r.view.call.owner);sending(p,input,2);
  now+=4000;assert(r.ui.invite([u.id]));await flush();u.ui.accept();await flush();
  for(const peer of [p,r,t,u])active(peer,3);
  assert(!p.contacts.has(u.id));sending(p,input,3);assert(input.enabled);
  for(const peer of [r,t,u,p]){peer.ui.hangup();await flush();}

  // A public join can overtake an invitation to the same person.
  now+=4000;host.contacts.add(t.id);t.contacts.add(host.id);
  host.voice.room({id:'public-race',name:'Open',voice:true,open:true});await flush();
  p.voice.join(host.id);q.voice.join(host.id);await flush();
  assert(p.ui.invite([t.id]));t.voice.join(host.id);await flush();
  for(const peer of [host,p,q,t]){active(peer,3);assert.equal(peer.view.call.free,2);}
  assert(!t.view.incoming&&!p.view.error);
  // The first two peers exit simultaneously before either gets the
  // other's message. The surviving pair can still invite a new person.
  host.ui.hangup();p.ui.hangup();await flush();
  assert(q.view.call.owner&&t.view.call.canInvite);active(q,1);active(t,1);
  assert(q.ui.invite([u.id]));await flush();u.ui.accept();await flush();
  for(const peer of [q,t,u])active(peer,2);
  for(const peer of [u,t,q]){peer.ui.hangup();await flush();}

  // Delay one handoff beyond the new coordinator's first roster and
  // reservation. The late peer must request a fresh list and seat count.
  now+=4000;assert(host.ui.call([p.id,q.id,r.id]));await flush();
  for(const peer of [p,q,r])peer.ui.accept();
  await flush();host.ui.hangup();
  const index=queue.findIndex(msg=>msg.to===r.id&&msg.m.type==='handoff');
  assert(index>=0);const [delayed]=queue.splice(index,1);await flush();
  assert(p.view.call.owner);assert(p.ui.invite([t.id]));await flush();
  queue.push(delayed);await flush();
  assert(r.view.call.canInvite);assert.equal(r.view.call.free,2);
  t.ui.accept();await flush();for(const peer of [p,q,r,t])active(peer,3);
  assert(r.ui.invite([u.id]));await flush();u.ui.accept();await flush();
  for(const peer of [p,q,r,t,u])active(peer,4);
  for(const peer of [q,r,t,u,p]){peer.ui.hangup();await flush();}
  await checkWaiting();
  await checkChannelKick();
  await checkChannelArrival();
  await checkLongInterruption();
  await checkChannelSlotGap();
  await checkPrivateReturn();
  await checkCamera();
  await checkSecurityGate();
  for(const p of clients.values()){
    assert(!p.voice.busy());assert.equal(p.voice.state().channels.length,0);
    assert(!p.unexpected);assert(p.pcs.every(pc=>pc.closed));p.voice.destroy();
  }
  assert.deepEqual([a.enabled,b.enabled,c.enabled],[2,1,0]);
  assert.equal(timers.size,0);
  console.log('Voice protocol OK: waiting call, admission, guest invitations, last seat races, handoff, channel kick, audio-only fallback, camera, certificate gate, reconnect and cleanup');
}
async function checkWaiting(){
  const clients=['e1','e2','e3','e4'].map(id=>participant(id.repeat(16)));
  const [host,peer,caller,other]=clients;
  for(const p of clients){
    p.contacts=new Set(clients.filter(q=>q!==p).map(q=>q.id));p.video=true;
    p.voice.surface((view,actions)=>{p.view=view;p.actions=actions;});
  }
  const dial=async()=>{
    now+=4000;assert(caller.actions.call([host.id]));await flush();
    assert(host.view.incoming.waiting);return caller.view.call.sid;
  };
  assert(host.actions.call([peer.id]));await flush();peer.actions.accept();await flush();
  host.actions.mic(true);const mic=host.mic,link=host.pcs[0];
  const sid=await dial();
  assert(!host.actions.answerWaiting(token(),true));
  assert(other.actions.call([host.id]));await flush();
  assert(!other.voice.busy());assert.equal(host.view.incoming.sid,sid);
  assert(host.actions.answerWaiting(sid,true));await flush();
  assert(caller.view.incoming.redirected&&!caller.view.call);
  assert(!caller.enabled);active(host,1);sending(host,mic,1);
  const reply=last(host.id,caller.id,'ring');
  caller.actions.decline();await flush();active(host,1);
  // Replaying an old response cannot replace a different outgoing call.
  const next=await dial();
  caller.voice.receive(host.id,{...reply,replyTo:{...reply.replyTo,sid:next}});
  await flush();assert.equal(caller.view.call.sid,next);assert(!caller.view.incoming);
  assert(host.actions.answerWaiting(next,true));caller.actions.hangup();
  await flush();assert(!caller.voice.busy());active(host,1);assert.equal(host.view.call.free,4);
  // A late acceptance or the end of the current call must not leave a
  // pending request, enable a microphone or force a new connection.
  const final=await dial();assert(host.actions.answerWaiting(final,true));await flush();
  caller.actions.accept();await flush();
  for(const p of [host,peer,caller])active(p,2);
  assert(!link.closed);sending(host,mic,2);assert.equal(caller.enabled,0);
  caller.actions.hangup();await flush();active(host,1);
  const waiting=await dial();host.actions.hangup();await flush();
  assert(!host.actions.answerWaiting(waiting,true));
  for(const p of clients)assert(!p.voice.busy());
}
async function checkChannelKick(){
  const all=['f1','f2','f3','f4'].map(id=>participant(id.repeat(16)));
  const [host,next,other,guest]=all;
  for(const p of all){
    p.contacts=new Set(all.filter(q=>q!==p).map(q=>q.id));p.video=true;
    p.voice.surface((view,actions)=>{p.view=view;p.actions=actions;});
  }
  const handle=(p,target)=>p.view.call.peers.find(x=>x.id===target.id)?.kickToken;
  const key=(p,target)=>last(p.id,target.id,'ready').key;
  // The caller in a private conversation has no moderation controls.
  assert(host.ui.call([guest.id]));await flush();guest.ui.accept();await flush();
  const previous=host.view.call.sid;
  assert(!handle(host,guest));assert(!host.ui.kick(guest.id,previous,1));
  guest.voice.receive(host.id,{type:'end',reason:'kick',sid:previous,key:key(host,guest)});
  active(guest,1);host.ui.hangup();await flush();now+=4000;

  const address=host.id+':'+token()+':'+token();
  assert(host.voice.channel(address,'Игры',[next.id,other.id,guest.id]));await flush();
  const sid=host.view.call.sid;
  assert(host.ui.invite([guest.id]));await flush();
  assert(!handle(host,guest));assert(!host.ui.kick(guest.id,sid,1));
  guest.ui.accept();await flush();
  const pc=host.pcs.at(-1),oldHandle=handle(host,guest);
  assert(Number.isSafeInteger(oldHandle)&&oldHandle>0);
  pc.connectionState='disconnected';pc.onconnectionstatechange();
  assert(!handle(host,guest));assert(!host.ui.kick(guest.id,sid,oldHandle));
  pc.connectionState='connected';pc.onconnectionstatechange();await flush();
  assert.notEqual(handle(host,guest),oldHandle);
  assert(!host.ui.kick(guest.id,sid,oldHandle));
  next.voice.join(host.id);other.voice.join(host.id);await flush();
  for(const p of all){active(p,3);p.ui.mic(true);}
  const camera=new VideoStream();assert(guest.ui.camera(camera,sid));await flush();
  const selected=handle(host,guest),voice=next.mic,remaining=host.mic;
  assert(!handle(next,guest));assert(!next.ui.kick(guest.id,sid,selected));
  assert(!host.ui.kick(host.id,sid,selected));assert(!host.ui.kick(next.id,sid,selected));
  assert(!host.ui.kick(guest.id,previous,selected));assert(!host.ui.kick(guest.id,sid,0));
  const end={type:'end',reason:'kick',sid,key:key(host,guest)};
  guest.voice.receive(next.id,{...end,key:key(next,guest)});
  guest.voice.receive(host.id,{...end,key:token()});
  guest.voice.receive(host.id,{...end,sid:previous});
  guest.voice.receive(host.id,{...end,key:undefined});
  active(guest,3);
  const oldRoster=last(host.id,guest.id,'members'),oldLeave={type:'leave',sid,key:end.key};
  guest.sharing=true;guest.voice.refresh();
  assert(host.ui.kick(guest.id,sid,selected));
  assert(!host.ui.kick(guest.id,sid,selected));
  assert(!host.voice.member(sid,guest.id)&&pc.closed);
  assert(!host.voice.screen(sid,guest.id,{op:'room'}));
  await flush();
  assert.equal(guest.flash,'Вас отключили от голосового канала');
  assert.equal(camera.tracks[0].readyState,'ended');
  assert(!guest.voice.busy());sending(guest,null,0);
  assert(guest.view.sharing);guest.sharing=false;
  for(const p of [host,next,other]){
    active(p,2);assert(!p.voice.member(sid,guest.id));assert.equal(p.view.call.free,3);
  }
  sending(next,voice,2);sending(host,remaining,2);
  // A kick is not a ban. Stale packets cannot reject a new visit under
  // the same channel SID or give an old confirmation a second effect.
  assert(guest.voice.join(host.id,sid));guest.voice.receive(host.id,end);await flush();
  assert.notEqual(handle(host,guest),selected);assert.notEqual(key(host,guest),end.key);
  assert(!host.ui.kick(guest.id,sid,selected));
  guest.voice.receive(host.id,end);guest.voice.receive(host.id,oldRoster);
  host.voice.receive(guest.id,oldLeave);await flush();
  for(const p of all)active(p,3);
  assert(!guest.mic);
  // Delay one handoff until the successor already controls the channel.
  // The successor is not even friends with the departing participant.
  next.contacts.delete(guest.id);guest.contacts.delete(next.id);
  host.ui.hangup();
  const index=queue.findIndex(q=>q.to===guest.id&&q.m.type==='handoff');
  assert(index>=0);const [late]=queue.splice(index,1);await flush();
  assert(next.view.call.owner);assert(!handle(next,guest));assert(handle(next,other));
  queue.push(late);await flush();
  assert(handle(next,guest));assert(next.ui.kick(guest.id,sid,handle(next,guest)));await flush();
  assert(!guest.voice.busy());active(other,1);active(next,1);sending(next,voice,1);
  assert(next.ui.kick(other.id,sid,handle(next,other)));await flush();
  active(next,0);assert(next.view.call.owner);assert(!other.voice.busy());
  next.ui.hangup();await flush();
}
async function checkChannelArrival(){
  const all=['d1','d2','d3'].map(id=>participant(id.repeat(16)));
  const [host,second,third]=all;
  for(const p of all){
    p.contacts=new Set(all.filter(q=>p!==q).map(q=>q.id));p.video=true;
    p.voice.surface((view,actions)=>{p.view=view;p.actions=actions;});
  }
  const address=host.id+':'+token()+':'+token();
  assert(host.voice.channel(address,'Канал',[second.id,third.id]));await flush();
  const sid=host.view.call.sid;
  second.voice.join(host.id,sid);await flush();
  const firstPair=[second,host].map(p=>{p.ui.mic(true);return [p,p.pcs.at(-1),p.mic];});
  const intact=n=>{
    for(const [p,pc,mic] of firstPair){
      assert.equal(p.view.call?.sid,sid,'an existing seat was evicted');
      active(p,n);assert(!pc.closed);assert.equal(pc.tx.sender.track,mic);
    }
  };
  const send=host.api.send;
  let blocked=0;
  host.api.send=(id,m,slot,retry)=>{
    if(id===second.id&&m.type==='members'&&m.list.length===2&&++blocked===1){
      assert.equal(retry,true);return false;
    }
    if(m.type==='members'&&m.list.length===1)assert(!retry,'removal must never be deferred');
    return send(id,m,slot);
  };
  third.voice.join(host.id,sid);await flush();assert.equal(blocked,1);
  const retry=[...timers].find(([,ms])=>ms===120)?.[0];assert(retry);
  assert(!host.voice.member(sid,third.id));assert(!third.pcs.length);intact(1);
  third.ui.hangup();await flush();
  assert(!timers.has(retry));retry();await flush();
  assert.equal(blocked,1);intact(1);assert(!third.voice.busy());
  assert(!second.voice.member(sid,third.id));
  console.log('PASS cancellation while waiting for group admission, late callback cannot restore access');
  blocked=0;
  third.voice.join(host.id,sid);await flush();
  const revoked=[...timers].find(([,ms])=>ms===120)?.[0];assert(revoked);
  host.voice.audience(address,[second.id]);await flush();
  assert(!timers.has(revoked));revoked();await flush();
  intact(1);assert(!third.voice.busy());assert(!third.pcs.length);
  host.voice.audience(address,[second.id,third.id]);await flush();
  console.log('PASS access revocation while a visitor waits cancels retries without issuing a media grant');
  third.voice.join(host.id,sid);await flush();intact(2);
  const beforePair=last(second.id,third.id,'ready').key;
  const repair={...last(second.id,host.id,'ready'),type:'sync',repair:third.id,grant:beforePair};
  host.voice.receive(second.id,{...repair,grant:token()});await flush();
  assert.equal(last(second.id,third.id,'ready').key,beforePair,'invalid grant accepted');
  host.voice.receive(second.id,repair);await flush();intact(2);active(third,2);
  const repaired=last(second.id,third.id,'ready').key;
  assert.notEqual(repaired,beforePair);
  assert.equal(last(third.id,second.id,'ready').key,repaired);
  host.voice.receive(second.id,repair);await flush();intact(2);
  assert.equal(last(second.id,third.id,'ready').key,repaired,'old repair replayed');
  console.log('PASS guest repair changes only the verified pair, rejects stale or mismatched grants');
  const stale=last(host.id,second.id,'members'),old=last(second.id,third.id,'ready');
  const oldPc=second.pcs.at(-1);
  // A channel survives a reconnect. Lose both leave notices to this
  // listener, then let the same visitor return with a fresh pair grant.
  third.ui.hangup();
  const drop=queue.findIndex(v=>v.to===second.id&&v.m.type==='leave');assert(drop>=0);
  const [late]=queue.splice(drop,1);
  host.api.send=(id,m,slot)=>id===second.id&&m.type==='members'||send(id,m,slot);
  await flush();host.api.send=send;
  third.voice.join(host.id,sid);await flush();intact(2);active(third,2);
  assert(oldPc.closed&&!second.pcs.at(-1).closed);
  const fresh=last(second.id,third.id,'ready');assert.notEqual(fresh.key,old.key);
  second.voice.receive(third.id,late.m);second.voice.receive(host.id,stale);
  second.voice.receive(third.id,{...stale,key:fresh.key,order:999});
  second.voice.receive(host.id,{...stale,key:token(),order:999});
  await flush();intact(2);assert.equal(last(second.id,third.id,'ready').key,fresh.key);
  // On a partially announced fourth admission, only recipients of the
  // proposal need a rollback and the newcomer must receive no pair keys.
  const fourth=participant('d4'.repeat(16));fourth.contacts=new Set([host.id]);
  host.contacts.add(fourth.id);
  host.voice.audience(address,[second.id,third.id,fourth.id]);await flush();
  const start=sent.length;
  host.api.send=(id,m,slot,addition)=>{
    if(id===third.id&&m.type==='members'&&m.list.length===3){assert(addition);return false;}
    return send(id,m,slot);
  };
  fourth.voice.join(host.id,sid);await flush();host.api.send=send;
  assert(!fourth.voice.busy());assert(!fourth.pcs.length);
  assert(!sent.slice(start).some(v=>v.to===fourth.id&&v.m.type==='members'));
  assert.deepEqual(sent.slice(start).filter(v=>v.to===second.id&&v.m.type==='members').map(v=>v.m.list.length),[3,2]);
  for(const peer of all){active(peer,2);assert(!peer.voice.member(sid,fourth.id));}
  intact(2);
  console.log('PASS failed partial announcement rolled back, existing three keep verified media');
  third.ui.hangup();await flush();intact(1);
  second.ui.hangup();await flush();host.ui.hangup();await flush();
  console.log('PASS re-entry after missed departure, fresh pair verification and no rollback to an old grant');
}
async function checkLongInterruption(){
  const all=['f1','f2','f3'].map(id=>participant(id.repeat(16)));
  const [host,second,third]=all;
  for(const p of all){
    p.contacts=new Set(all.filter(q=>p!==q).map(q=>q.id));p.video=true;
    p.voice.surface((view,actions)=>{p.view=view;p.actions=actions;});
  }
  const address=host.id+':'+token()+':'+token();
  assert(host.voice.channel(address,'Канал',[second.id,third.id]));await flush();
  const sid=host.view.call.sid;
  for(const p of [second,third]){assert(p.voice.join(host.id,sid));await flush();}
  for(const p of all){active(p,2);p.ui.mic(true);}
  const microphones=all.map(p=>p.mic),protectedPeers=second.pcs.slice();
  const old=last(host.id,third.id,'ready'),existing=new Set(timers.keys());
  host.api.online=id=>id!==third.id;third.api.online=id=>id!==host.id;
  host.voice.gone(third.id,true);third.voice.gone(host.id,true);
  await flush();
  for(const delay of [32000,32000]){
    const due=[...timers].filter(([fn,ms])=>!existing.has(fn)&&ms===delay);
    assert.equal(due.length,2);
    now+=delay;
    for(const [fn] of due){timers.delete(fn);fn();}
    await flush();
    for(const p of all){
      assert.equal(p.view.call.sid,sid);assert.equal(p.view.call.host,host.id);
      assert.equal(p.voice.health(sid).members,3);
    }
    for(const pc of protectedPeers){assert(!pc.closed);assert.equal(pc.tx.sender.track,microphones[1]);}
    assert(host.voice.recovering(third.id)&&third.voice.recovering(host.id));
  }
  const stale=[...timers].filter(([fn,ms])=>!existing.has(fn)&&ms===26000);
  assert.equal(stale.length,2);
  host.api.online=third.api.online=()=>true;
  third.voice.receive(host.id,old);assert(!third.voice.mediaActive(host.id));
  host.voice.linkReady(third.id);third.voice.linkReady(host.id);await flush();
  for(const [fn] of stale){assert(!timers.has(fn));fn();}
  await flush();
  for(const [i,p] of all.entries()){active(p,2);sending(p,microphones[i],2);}
  for(const pc of protectedPeers)assert(!pc.closed);
  for(const p of all){p.ui.hangup();await flush();}
  console.log('PASS 64s isolated host link loss keeps all seats, other media and input tracks, stale callbacks ignored');
}
async function checkChannelSlotGap(){
  const all=['e1','e2','e3'].map(id=>participant(id.repeat(16)));
  const [host,second,third]=all;
  const links=new Map(all.map(p=>[p.id,{readyState:'open'}]));
  for(const p of all){
    p.contacts=new Set(all.filter(q=>p!==q).map(q=>q.id));p.video=true;
    p.api.slot=p.api.ownSlot=()=>false;
    p.api.control=(id,slot)=>slot!==true?links.get(id):undefined;
    p.voice.surface((view,actions)=>{p.view=view;p.actions=actions;});
  }
  const address=host.id+':'+token()+':'+token();
  assert(host.voice.channel(address,'Канал',[second.id,third.id]));await flush();
  const sid=host.view.call.sid;
  assert(second.voice.join(host.id,sid));await flush();
  const original=host.pcs[0];
  third.pendingTransport=true;
  const offline=new Set(),dials=[];
  third.api.control=(id,slot)=>!offline.has(id)&&slot!==true?links.get(id):undefined;
  third.api.dial=(id,slot)=>dials.push([id,slot]);
  assert(third.voice.join(host.id,sid));third.ui.mic(true);await flush();
  assert.equal(third.pcs.length,2);
  for(const peer of [second,host]){
    offline.add(peer.id);third.voice.gone(peer.id,true);
  }
  for(const pc of third.pcs){
    pc.transport.state='connected';
    pc.transport.dispatchEvent(new Event('statechange'));
  }
  await flush();
  assert.equal(third.view.call?.sid,sid);assert.equal(dials.length,2);
  assert(dials.every(([,slot])=>slot===false));
  assert(third.pcs.every(pc=>!pc.closed&&!pc.tx.sender.attached&&!pc.camera.sender.attached));
  assert(!third.view.call.privacy.secure);
  assert(!original.closed);active(host,2);active(second,2);
  for(const peer of [host,second]){offline.delete(peer.id);third.voice.linkReady(peer.id);await flush();}
  for(const p of all)active(p,2);
  assert(!original.closed);sending(third,third.mic,2);
  for(const p of all){p.ui.hangup();await flush();}
  console.log('PASS control slots disappear during initial DTLS, no media before recheck, original call retained');
}
async function checkPrivateReturn(){
  const all=['91','92','93'].map(id=>participant(id.repeat(16)));
  const [host,guest,other]=all;
  for(const p of all){
    p.contacts=new Set(all.filter(q=>p!==q).map(q=>q.id));p.video=true;
    p.api.slot=p.api.ownSlot=()=>false;p.deliverySlot=false;
    p.voice.surface((view,actions)=>{p.view=view;p.actions=actions;});
  }
  const room=host.id+':'+token()+':'+token(),wrong=host.id+':'+token()+':'+token();
  assert(host.voice.channel(room,'Same name',[other.id]));await flush();
  const sid=host.view.call.sid;
  assert(host.actions.invite([guest.id]));await flush();
  assert(!guest.view.incoming.roomKey);
  guest.actions.accept();guest.ui.mic(true);host.ui.mic(true);await flush();
  const input=guest.mic,first=last(host.id,guest.id,'ready');
  active(guest,1);active(host,1);
  const index=sent.length;
  host.ui.hangup();await flush();active(guest,0);
  const notice=last(guest.id,host.id,'seatNotice');
  assert.equal(notice.count,1);
  assert.equal(host.voice.state().channels[0].privateReturn,true);
  assert(!JSON.stringify(host.voice.state()).includes(notice.secret));
  assert(!other.voice.state().channels.length);
  const request={sid,type:'joinGroup',key:token(),resumeSeat:notice.secret};
  const n=sent.length;
  guest.voice.receive(other.id,request,false);
  guest.voice.receive(host.id,request,true);
  guest.voice.receive(host.id,{...request,resumeSeat:token()},false);
  guest.voice.receive(host.id,{...request,sid:token()},false);
  guest.blocked.add(host.id);guest.voice.receive(host.id,request,false);guest.blocked.clear();
  assert.equal(sent.length,n);assert(!guest.voice.pending(host.id));
  assert(!host.voice.joinGroup(guest.id,sid,wrong,'Same name',true));
  assert(host.voice.joinGroup(guest.id,sid,room,'Same name',true));await flush();
  active(guest,1);active(host,1);assert.equal(host.view.call.sid,sid);
  assert.notEqual(last(host.id,guest.id,'ready').key,first.key);
  sending(guest,input,1);assert.equal(guest.enabled,1);
  assert(!sent.slice(index).some(q=>q.to===guest.id&&JSON.stringify(q.m).includes(room)));
  assert(!sent.slice(index).some(q=>q.to===other.id&&JSON.stringify(q.m).includes(notice.secret)));
  host.ui.hangup();
  const leave=queue.shift();
  assert.equal(leave.m.type,'leave');guest.voice.receive(host.id,leave.m,false);
  const dropped=queue.findIndex(q=>q.m.type==='seatNotice');
  assert(dropped>=0);queue.splice(dropped,1);await flush();
  assert(!host.voice.state().channels.length);
  const retry=[...timers].findLast(([,ms])=>ms===1300)?.[0];
  assert(retry);timers.delete(retry);retry();await flush();active(guest,0);
  const next=last(guest.id,host.id,'seatNotice');assert.notEqual(next.secret,notice.secret);
  assert.equal(host.voice.state().channels[0].count,1);
  host.voice.gone(guest.id,true);guest.voice.gone(host.id,true);
  assert(!host.voice.state().channels.length);
  host.voice.linkReady(guest.id);guest.voice.linkReady(host.id);await flush();
  assert.equal(host.voice.state().channels[0].count,1);
  guest.voice.receive(host.id,request,false);assert(!guest.voice.pending(host.id));
  host.voice.receive(guest.id,{...notice,count:0},false);
  assert.equal(host.voice.state().channels[0].count,1);
  assert(host.voice.channel(room,'Same name',[other.id]));await flush();active(guest,1);
  assert.equal(host.view.call.sid,sid);sending(guest,input,1);
  host.ui.hangup();
  // Click before the guest even receives leave. The authenticated, ordered
  // link must still lead both clients back to the same session.
  assert(host.voice.channel(room,'Same name',[other.id]));await flush();
  active(host,1);active(guest,1);assert.equal(host.view.call.sid,sid);sending(guest,input,1);
  host.ui.hangup();await flush();guest.ui.hangup();await flush();
  host.voice.receive(guest.id,next,false);
  assert(!host.voice.state().channels.length);
  console.log('PASS private same-session return, no group credentials, wrong slot, block, stale grant, repeated leave and cleanup');
  now+=4000;
  assert(host.voice.channel(room,'Same name',[other.id]));await flush();
  const otherSid=host.view.call.sid;
  assert.notEqual(sid,otherSid);
  assert(host.actions.invite([guest.id]));await flush();guest.actions.accept();await flush();
  assert(other.voice.join(host.id,otherSid));await flush();
  const stable=guest.pcs.at(-1);
  host.ui.hangup();await flush();
  assert(other.view.call.owner&&!guest.view.call.owner,'prefer an existing member over the lower guest ID');
  assert.equal(guest.view.call.host,other.id);assert(!stable.closed);
  other.voice.audience(room,[host.id]);
  assert(host.voice.channel(room,'Same name',[other.id]));await flush();
  for(const q of all){active(q,2);assert.equal(q.view.call.sid,otherSid);}
  assert(!stable.closed);
  for(const q of [guest,host,other]){q.ui.hangup();await flush();}
  console.log('PASS missed presence, signal reconnect and immediate return, group member succeeds ahead of external guest');
}
async function checkSecurityGate(){
  const x=participant('8'.repeat(32)),y=participant('9'.repeat(32));
  for(const [p,q] of [[x,y],[y,x]]){
    p.contacts=new Set([q.id]);p.video=true;
    p.voice.surface((view,actions)=>{p.view=view;p.actions=actions;});
    p.certificate=Buffer.from('different test certificate');
  }
  async function begin(){
    now+=4000;assert(x.actions.call([y.id],'',true));await flush();
    x.actions.mic(true);assert(x.actions.camera(new VideoStream(),x.view.call.sid));
    y.actions.accept();y.actions.mic(true);assert(y.actions.camera(new VideoStream(),y.view.call.sid));
    await flush();
  }
  // Even with both devices enabled, no live track may ever have been
  // attached if the transport certificate did not match authenticated SDP.
  await begin();
  for(const client of [x,y]){
    const pc=client.pcs.at(-1);
    assert(pc.closed&&!client.voice.busy());
    assert(pc.camera&&pc.tx&&!pc.camera.sender.attached&&!pc.tx.sender.attached);
    client.certificate=leaf;
  }
  x.pendingTransport=true;
  await begin();
  const staged=x.pcs.at(-1);
  assert(!staged.tx.sender.attached&&!staged.camera.sender.attached&&!x.view.call.privacy.secure);
  x.pendingTransport=false;staged.transport.state='connected';
  staged.transport.dispatchEvent(new Event('statechange'));await flush();
  active(x,1);active(y,1);
  console.log('PASS early connection event waits for DTLS without attaching camera or microphone');
  const pc=x.pcs.at(-1),peer=x.view.call.peers[0];
  assert(peer.secure&&peer.verificationCode&&x.view.call.privacy.secure);
  assert(pc.tx.sender.track&&pc.camera.sender.track);
  pc.connectionState='disconnected';pc.onconnectionstatechange();
  assert(!x.view.call.privacy.secure&&!x.view.call.privacy.code);
  assert.equal(pc.tx.sender.track,null);assert.equal(pc.camera.sender.track,null);
  pc.connectionState='connected';pc.onconnectionstatechange();await flush();
  active(x,1);assert(x.view.call.privacy.secure&&pc.tx.sender.track&&pc.camera.sender.track);
  pc.connectionState='disconnected';pc.onconnectionstatechange();
  x.certificate=Buffer.from('different test certificate');
  pc.connectionState='connected';pc.onconnectionstatechange();await flush();
  assert(pc.closed&&!x.voice.busy()&&!y.voice.busy());
  assert.equal(pc.tx.sender.track,null);assert.equal(pc.camera.sender.track,null);
}
async function checkCamera(){
  const x=participant('1'.repeat(32)),y=participant('2'.repeat(32)),z=participant('3'.repeat(32));
  for(const p of [x,y,z]){
    p.contacts=new Set([x,y,z].filter(q=>p!==q).map(q=>q.id));
    if(p===z)continue;
    p.video=true;
    p.voice.surface((view,actions)=>{p.view=view;p.actions=actions;});
  }
  const channel=x.id+':'+token()+':'+token();
  assert(x.voice.channel(channel,'Public',[y.id]));await flush();
  const sid=x.view.call.sid;
  assert.equal(y.voice.state().channels[0].roomKey,channel);
  assert.equal(z.voice.state().channels.length,0);
  x.voice.receive(z.id,{type:'join',sid});assert.equal(x.view.call.peers.length,0);
  x.voice.audience(channel,[z.id]);await flush();
  assert.equal(y.voice.state().channels.length,0);
  assert.equal(z.voice.state().channels[0].roomKey,channel);
  x.voice.receive(y.id,{type:'join',sid});assert.equal(x.view.call.peers.length,0);
  x.ui.hangup();await flush();
  const stream=new VideoStream(),track=stream.getVideoTracks()[0];
  assert(!x.actions.camera(stream,sid));
  assert(x.actions.call([y.id],'',true));await flush();
  const current=x.view.call.sid;
  assert(!x.actions.camera(stream,sid));
  assert(x.actions.camera(stream,current));
  assert(y.view.incoming.video);assert.equal(x.pcs.length+y.pcs.length,0);
  y.actions.accept();await flush();
  active(x,1);active(y,1);
  const caller=x.pcs.at(-1),answer=y.pcs.at(-1);
  assert.equal(caller.camera.sender.track,track);assert.equal(answer.camera.sender.track,null);
  assert(y.view.call.peers[0].camera);assert(!x.view.call.peers[0].camera);
  const status=last(x.id,y.id,'status');
  y.voice.receive(x.id,{...status,type:'camera',on:true});
  assert(!y.view.call.camera);assert.equal(y.enabled,0);
  const local=new VideoStream();
  assert(y.actions.camera(local,current));await flush();assert(x.view.call.peers[0].camera);
  assert(y.actions.camera(null,current));await flush();
  assert.equal(local.tracks[0].readyState,'ended');assert(!x.view.call.peers[0].camera);
  assert.equal(x.pcs.length+y.pcs.length,2);assert.equal(track.readyState,'live');
  // A participant still on the classic panel negotiates only an audio
  // section, while the existing camera continues between the first pair.
  assert(x.actions.invite([z.id]));await flush();z.ui.accept();await flush();
  active(z,2);assert(z.pcs.every(pc=>!pc.camera));assert.equal(caller.camera.sender.track,track);
  const lost=new VideoStream();
  y.actions.camera(lost,current);await flush();lost.tracks[0].onended();await flush();
  assert(!x.view.call.peers.find(p=>p.id===y.id).camera);assert(!y.view.call.camera);
  x.actions.hangup();await flush();assert.equal(track.readyState,'ended');active(y,1);active(z,1);
  y.actions.hangup();await flush();
}
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1;});
else module.exports={participant,flush,last,active,sending,token,queue,sent,timers,clients};
