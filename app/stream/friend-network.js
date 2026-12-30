// Shared profile discovery and authenticated friend protocol on desktop and Android.
(()=>{
'use strict';
const {random,to64,decode,encoder,signature,digest,valid,archives}=createFrameProfiles();
// The ordinary address stays compatible with existing accounts. A phone
// enrolled alongside a computer publishes a second address for the same UID.
const streamCode=(id,secondary=false)=>(secondary?'pfa':'pf4')+id;
const tag='screen-friends-v4';
class Network {
  constructor(me,book,hooks){
    this.me=me;this.book=book;this.cb=hooks;
    this.links=new Map();this.standby=new Map();this.nextTry=new Map();
    this.online=false;this.connecting=false;this.destroyed=false;
    this.generation=0;this.channels=new WeakSet();
    // Per-session totals only. No identifiers, message content or disk writes.
    this.quality={checks:0,stalls:0,rerouted:0,blocked:0,retried:0,voice:0,resumed:0,overlap:0,late:0,media:0};
    // Private transport builds must never start legacy discovery, including retries.
    if(hooks.standalone)return;
    this.recover=()=>this.wake(true);
    this.visible=()=>{if(!document.hidden&&window.FrameAndroid?.foreground!==false)this.wake(false);};
    window.addEventListener('online',this.recover);
    window.addEventListener('frameroomactivity',this.visible);
    document.addEventListener('visibilitychange',this.visible);
    this.unwatch=window.FrameConnect?.network?.(e=>{
      const key=JSON.stringify([e.network,e.vpnTransport,e.mobileState,e.dialVpn,e.blocked,e.resumeList]);
      const changed=this.networkKey!==undefined&&this.networkKey!==key;
      this.networkKey=key;
      if(changed&&e.network!=='offline')this.wake(true);
    });
    this.boot();this.timer=setInterval(()=>this.refresh(),4800);
  }
  close(){
    this.destroyed=true;this.generation++;this.unwatch?.();this.cb.paths?.close();
    if(this.recover){
      window.removeEventListener('online',this.recover);
      window.removeEventListener('frameroomactivity',this.visible);
      document.removeEventListener('visibilitychange',this.visible);
    }
    clearInterval(this.timer);clearTimeout(this.retry);clearTimeout(this.timeout);clearTimeout(this.waking);
    for(const link of [...this.standby.values(),...this.links.values()])link.drop();
    this.retire();this.links.clear();
  }
  retire(){
    clearTimeout(this.timeout);
    const s=this.s;this.s=null;this.connecting=false;this.online=false;
    s?.disconnect().catch(()=>{});
  }
  status(on,stage=on?'online':'connecting'){
    this.online=on;this.stage=stage;this.cb.status(on,stage);
  }
  wake(changed=false){
    if(this.destroyed||this.cb.standalone)return;
    this.changed=this.changed||changed;
    clearTimeout(this.waking);
    const wake=this.waking=setTimeout(()=>{
      if(this.destroyed||this.waking!==wake)return;
      this.waking=0;
      const moved=this.changed;this.changed=false;
      if(moved)this.generation++;
      // An SCTP channel can still report "open" after Android changed
      // networks. Probe it before retiring it, including a call on standby.
      for(const [id,l] of [...this.links,...this.standby]){
        if(moved||Date.now()-l.at>37000)this.probe(l);
        else if(this.cb.profile&&this.book.contacts[id]?.state==='friend')this.beat(l);
        // After a long sleep ask the live profile for current consent.
        if(l.routeId&&!l.routeTimer&&this.book.contacts[id]?.state==='friend')this.cb.shareRoute?.(id);
      }
      // Never replace an SDK carrying a live authenticated data channel.
      if(!this.links.size&&(moved||!this.online&&!this.connecting)){
        this.retire();this.boot();
      }else if(this.online){this.nextTry.clear();this.refresh();}
    },350);
  }
  // A timed-out call check can mean the old SCTP channel is only open
  // locally. Never carry that suspicion over to a new link or another slot.
  watchWake(id,waiting){
    const l=this.links.get(id);
    if(!l)return;
    const received=l.received,generation=this.generation;
    return ()=>{
      if(this.generation===generation&&this.links.get(id)===l&&this.book.contacts[id]?.state==='friend'&&
         (l.received===received||l.feedback&&waiting?.()))this.probe(l,waiting);
    };
  }
  probe(l,waiting){
    if(!l||this.destroyed)return;
    const directional=!!(l.feedback&&waiting);
    if(l.probe&&l.probeGeneration===this.generation){
      if(!directional)return;
      // A wake check can overlap the first send. Upgrade passive evidence
      // once, and share the resulting challenge across the pending jobs.
      if(l.proof){
        if(l.waiters.size<16)l.waiters.add(waiting);
        return;
      }
      this.quality.overlap++;
    }
    clearTimeout(l.probe);
    l.probeGeneration=this.generation;
    const serial=l.received;
    // On an active conversation, unrelated inbound traffic cannot prove
    // that our outgoing packets arrived. Old peers retain the passive test.
    const proof=directional?random(16):undefined;
    const waiters=l.waiters=proof?new Set([waiting]):null;
    const pending=()=>!!waiters&&Array.from(waiters).some(test=>test());
    // Two missed round trips after the 900 ms delivery check. Passive
    // network probes keep their longer deadline for sleeping clients.
    l.proof=proof;clearTimeout(l.recheck);
    this.quality.checks++;
    this.beat(l,true,proof);
    const probe=l.probe=setTimeout(()=>{
      if(l.probe!==probe||l.probeGeneration!==this.generation)return;
      l.probe=0;l.proof=undefined;l.waiters=null;clearTimeout(l.recheck);
      if(this.destroyed)return;
      if(proof){
        if(this.link(l.peer,l.secondary)!==l||this.book.contacts[l.peer]?.state!=='friend')return;
        if(!pending()){this.quality.late++;return;}
        // Never interrupt working media to repair a stalled chat.
        if(this.cb.recovering?.(l.peer)||this.cb.mediaActive?.(l.peer))return;
      }else if(l.received!==serial)return;
      this.quality.stalls++;
      const id=this.links.get(l.peer)===l?l.peer:null;
      l.drop();
      if(!this.links.size)this.wake(true);
      // Pull the next scheduled dial forward for this friend only. Keep
      // healthy peers, a promoted backup and media recovery undisturbed.
      else if(id&&!this.destroyed&&!this.cb.standalone&&!this.links.has(id)&&
              this.book.contacts[id]?.state==='friend'&&!this.cb.recovering?.(id))
        this.dial(id,false,this.cb.pending?.(id)?l.secondary:undefined);
    },proof?1800:6000);
    if(proof)l.recheck=setTimeout(()=>{
      if(!this.destroyed&&l.probe===probe&&l.probeGeneration===this.generation&&pending()&&
         this.book.contacts[l.peer]?.state==='friend')this.beat(l,true,proof);
    },700);
  }
  // Echo the last greeting seen on this authenticated data channel. A
  // suspended phone can miss a whole change without the socket closing.
  beat(link,probe=false,challenge,echo){
    link.send?.({op:'heartbeat',probe,challenge,echo,seenCard:this.cb.profile?link.receivedCard||'':undefined});
  }
  sendProfile(id,link,packet=this.cb.profile?.(id)){
    if(!link||!packet||this.destroyed||this.book.contacts[id]?.state!=='friend')return false;
    if(!this.cb.profile)return link.send(packet);
    const cardId=random(16);
    link.retryProfile=!link.send({...packet,cardId});
    if(!link.retryProfile)link.sentCard=cardId;
    return !link.retryProfile;
  }
  // Each installation must save its own address for offline delivery. An
  // open SCTP channel only confirms queuing, not that the peer is ready.
  sendRoute(id,link,packet){
    if(!link||this.destroyed||this.book.contacts[id]?.state!=='friend')return false;
    clearTimeout(link.routeTimer);
    const routeId=link.routeId=random(16),delays=[1000,3000,8000];
    const send=()=>{
      if(this.destroyed||link.routeId!==routeId||this.book.contacts[id]?.state!=='friend'||
         this.links.get(id)!==link&&this.standby.get(id)!==link)return false;
      const sent=link.send({...packet,routeId});
      link.routeTimer=delays.length?setTimeout(send,delays.shift()):0;
      return sent;
    };
    return send();
  }
  watch(s){
    clearTimeout(this.timeout);
    const watch=this.timeout=setTimeout(()=>{if(this.timeout===watch&&this.s===s)this.restart();},15000);
  }
  ready(){
    clearTimeout(this.timeout);clearTimeout(this.retry);this.timeout=this.retry=0;
    this.connecting=false;this.nextTry.clear();this.status(true);this.refresh();
  }
  async boot(){
    if(this.cb.standalone||this.destroyed||this.connecting||this.online)return;
    clearTimeout(this.retry);
    if(this.links.size){this.restart();return;}
    this.retire();this.connecting=true;this.nextTry.clear();this.status(false);
    let s;
    try{
      s=this.s=new VDONinjaSDK({forceTURN:this.cb.relay,...this.cb.paths?{stunServers:this.cb.relay?[]:[{urls:'stun:www.turn.vdo.ninja:3478'}]}:{},host:'wss://wss.vdo.ninja',salt:'vdo.ninja',debug:false});
      const on=(ev,fn)=>s.addEventListener(ev,e=>{if(s===this.s)fn(e.detail);});
      on('dataChannelOpen',d=>this.channel(s,d));
      on('connectionFailed',()=>{if(this.cb.relay)this.cb.failed();});
      on('reconnecting',()=>{this.status(false,'retry');this.watch(s);});
      on('reconnected',()=>this.ready());
      on('reconnectFailed',()=>this.restart());
      on('disconnected',d=>{if(!d?.willReconnect)this.restart();});
      // Includes the WebSocket handshake and publication. Old promises can
      // settle after a network change and must not unlock a newer attempt.
      this.watch(s);
      await s.connect();
      if(this.s!==s)return;
      await s.publish(new MediaStream(),{streamID:streamCode(this.me.id,this.cb.secondary)});
      if(this.s===s)this.ready();
    }catch{if(!s||this.s===s)this.restart();}
  }
  restart(){
    if(this.destroyed)return;
    clearTimeout(this.timeout);clearTimeout(this.retry);
    if(!this.links.size)this.retire();
    this.connecting=false;this.status(false,'retry');
    const retry=this.retry=setTimeout(()=>{if(this.retry===retry)this.boot();},8000);
  }
  link(id,secondary){
    const main=this.links.get(id),extra=this.standby.get(id);
    if(secondary===undefined||main?.secondary===secondary)return main;
    if(extra?.secondary===secondary)return extra;
  }
  dial(id,immediate=false,slot){
    if(!valid(id)||id===this.me.id||(!this.cb.paths&&this.book.contacts[id]?.mesh)||!this.online||this.link(id,slot))return;
    const until=this.nextTry.get(id)||0;
    if(until>Date.now()&&!immediate)return;
    this.nextTry.set(id,Date.now()+27000+Math.random()*4200);
    const view=secondary=>this.s.view(streamCode(id,secondary),{audio:false,video:false,downloads:false}).catch(()=>{});
    if(slot!==undefined){view(slot);return true;}
    view(false);
    // Phones also dial out. Look up the extra slot for new requests, known
    // two-device friends and phone-to-phone recovery without a running PC.
    const r=this.book.contacts[id];
    if(this.cb.secondary||r?.multiple||r?.state==='sent')view(true);
    return true;
  }
  forget(id){
    this.standby.get(id)?.drop();this.links.get(id)?.drop();
  }
  activate(id,link){
    this.standby.delete(id);
    const old=this.links.get(id);
    if(old&&old!==link)this.standby.set(id,old);
    this.links.set(id,link);
    this.cb.selected?.(id,link.secondary);
    this.cb.ready(id);
  }
  refresh(){
    if(this.destroyed)return;
    const now=Date.now();
    for(const [id,l] of this.standby){
      if(l.dc.readyState!=='open'||now-l.at>95000){l.drop();continue;}
      if(!l.secondary&&!this.cb.busy?.())this.activate(id,l);
      if(l.retryProfile)this.sendProfile(id,l);
      if(now-l.lastBeat>18500){this.beat(l);l.lastBeat=now;}
    }
    for(const [id,l] of this.links){
      const backup=this.standby.get(id);
      if(l.dc.readyState!=='open'||now-l.at>95000||backup&&!this.cb.busy?.()&&
         (l.pc.connectionState==='failed'||l.pc.connectionState==='disconnected'||now-l.at>13000&&backup.at>l.at)){
        l.drop();continue;
      }
      if(l.retryProfile)this.sendProfile(id,l);
      if(l.retryPresence&&this.book.contacts[id]?.state==='friend')this.cb.presence(id);
      if(now-l.lastBeat>(backup?4000:18500)){this.beat(l,!!backup);l.lastBeat=now;}
    }
    for(const [id,r] of Object.entries(this.book.contacts)){
      if(!this.cb.paths&&r.mesh||r.state==='blocked'||r.state==='declined')continue;
      if(!this.links.has(id)){
        // The call retries its exact installation in a deterministic order.
        // A generic parallel dial could replace the channel mid-offer.
        if(!this.cb.recovering?.(id)&&(r.state==='sent'||r.state==='friend'||r.state==='incoming'))this.dial(id);
      }else if(r.state==='sent'&&now-(r.requestAt||0)>45000)this.cb.ready(id);
    }
  }
  send(id,payload){
    if(payload.op==='chat'&&payload.body?.op==='channelFile'&&payload.body.kind==='get'&&payload.body.author===id){
      const extra=this.standby.get(id)?.send(payload);
      return this.links.get(id)?.send(payload)===true||extra===true;
    }
    const other=this.standby.get(id);
    if(payload.op==='pushRoute'&&(payload.target||payload.off)){
      if(other)this.sendRoute(id,other,payload);
      return this.sendRoute(id,this.links.get(id),payload);
    }
    if(payload.op==='friend'){
      if(other)this.sendProfile(id,other,payload);
      return this.sendProfile(id,this.links.get(id),payload);
    }
    if(other&&(payload.op==='presence'||payload.op==='remove'||
       payload.op==='chat'&&['ack','reject'].includes(payload.body?.op)||
       payload.op==='pushRoute'&&payload.wakeReply))other.send(payload);
    return this.links.get(id)?.send(payload)===true;
  }
  channel(s,d){
    const c=s.connections.get(d.uuid)?.[d.type],dc=c?.dataChannel,pc=c?.pc;
    if(this.destroyed||s!==this.s||!dc||!pc||dc.readyState!=='open'||this.channels.has(dc))return;
    this.channels.add(dc);
    // Bind identity signatures to both DTLS certificates and fresh challenges.
    // Keep the existing colon-separated proof format for stored friends.
    const fingerprint=desc=>FrameCallSecurity.fingerprint(desc?.sdp).match(/../g)?.join(':');
    const mine=fingerprint(pc.localDescription),theirs=fingerprint(pc.remoteDescription);
    if(!mine||!theirs||(this.cb.relay&&pc.getConfiguration().iceTransportPolicy!=='relay')){
      dc.close();pc.close();this.cb.alert();return;
    }
    const n=random(16),me=this.me;
    let peer='',nonce='',key=null,ok=false,dead=false;
    const emit=data=>{
      // Keep a small reserve for membership revocation and teardown.
      const p=data.p;
      const control=p?.op==='voice'&&['members','sync','handoff','end','leave'].includes(p.type);
      // File traffic can fill the ordinary buffer. Keep a small lane for
      // short handshake/receipt packets below the teardown reserve.
      const urgent=p?.op==='voice'&&(['ring','ringing','accept','check','confirm','ready','ice','decline','busy'].includes(p.type)||
        (p.type==='offer'||p.type==='answer')&&p.sdp?.length<=8192)||
        p?.op==='pushRoute'&&(p.wakeCheck||p.wakeReply||p.wakeAnswered)||
        p?.op==='heartbeat'&&(p.challenge||p.echo)||
        p?.op==='chat'&&(['ack','reject'].includes(p.body?.op)||
          p.body?.op==='begin'&&p.body.body?.kind==='message'&&!p.body.body.file&&p.body.body.text?.length<=3000);
      if(dead||dc.readyState!=='open'||dc.bufferedAmount>(control?163840:urgent?147456:131072)||s!==this.s)return false;
      try{dc.send(JSON.stringify({pipe:{[tag]:data}}));return true;}catch{return false;}
    };
    const drop=()=>{
      if(dead)return;dead=true;clearTimeout(deadline);clearTimeout(l.probe);clearTimeout(l.recheck);l.probe=0;l.waiters=null;clearTimeout(l.routeTimer);
      const selected=this.links.get(peer)===l,backup=this.standby.get(peer)===l;
      if(backup)this.standby.delete(peer);
      if((selected||backup)&&!this.destroyed)this.cb.lost?.(peer,l.secondary,dc);
      if(peer&&this.links.get(peer)===l){
        this.links.delete(peer);this.nextTry.delete(peer);
        const next=this.standby.get(peer);
        if(next&&!this.destroyed&&(this.book.contacts[peer]?.state==='friend'||this.cb.pending?.(peer))&&next.dc.readyState==='open'){
          this.activate(peer,next);
          next.send({op:'resumeFriend'});
        }else if(!this.destroyed)this.cb.gone(peer);
      }
      if(dc.readyState==='open')dc.close();
      if(pc.connectionState!=='closed')pc.close();
    };
    const l={dc,pc,received:0,at:Date.now(),lastBeat:Date.now(),send:p=>ok&&emit({t:'msg',p}),drop};
    const deadline=setTimeout(()=>{if(!ok)drop();},18000);
    const bytes=(...a)=>encoder.encode(JSON.stringify([tag,...a]));
    const process=async a=>{
      if(dead||s!==this.s||!a||typeof a!=='object')return;
      if(a.t==='hello'&&!peer){
        if(!valid(a.n)||typeof a.pub!=='string'||a.pub.length>115)return drop();
        // Check the actual transport of the authenticated control channel.
        // Use the peer's advertised identity only after the checks below.
        // The data channel and the DTLS state notification can arrive
        // on adjacent turns. Keep the original handshake deadline.
        const current=()=>!dead&&s===this.s&&dc.readyState==='open';
        const pending=FrameCallSecurity.pendingTransport(pc,[pc.sctp?.transport],current);
        if(pending)await pending;
        if(!current())return drop();
        await FrameCallSecurity.verifyTransport(pc.sctp?.transport,theirs.replaceAll(':',''),pc);
        if(dead||s!==this.s)return;
        const raw=decode(a.pub);
        peer=await digest(raw);nonce=a.n;
        if(peer===me.id||(!this.cb.paths&&this.book.contacts[peer]?.mesh)||this.book.contacts[peer]?.state==='blocked')return drop();
        l.secondary=a.secondary===true;
        if(d.type==='viewer'&&d.streamID!==streamCode(peer,l.secondary))return drop();
        key=await archives.verifier(peer,a.pub,a.trail);
        if(dead||s!==this.s)return;
        const proof=await crypto.subtle.sign(signature,me.key,bytes(me.id,peer,n,nonce,mine,theirs));
        emit({t:'proof',sig:to64(proof)});
      }else if(a.t==='proof'&&peer&&key&&!ok){
        if(typeof a.sig!=='string'||a.sig.length>128||
           !await crypto.subtle.verify(signature,key,decode(a.sig),bytes(peer,me.id,nonce,n,theirs,mine))){this.cb.alert();return drop();}
        if(dead||s!==this.s||this.book.contacts[peer]?.state==='blocked')return drop();
        clearTimeout(deadline);ok=true;l.peer=peer;
        const prev=this.links.get(peer),spare=this.standby.get(peer);
        const same=prev?.secondary===l.secondary?prev:spare;
        const preferred=(peer>me.id?'viewer':'publisher')===d.type;
        if(same&&same.dc!==dc&&same.dc.readyState==='open'&&!preferred)return drop();
        this.nextTry.delete(peer);l.send({op:'hello',delivery:1});
        if(prev&&prev.secondary!==l.secondary){
          if(spare){this.standby.delete(peer);spare.drop();}
          if(!l.secondary&&!this.cb.busy?.())this.activate(peer,l);
          else{
            this.standby.set(peer,l);
            this.sendProfile(peer,l);
            this.cb.extraReady?.(peer);
            this.cb.presence(peer);
            this.cb.shareRoute?.(peer);
          }
        }else{
          this.links.set(peer,l);
          if(prev&&prev.dc!==dc)prev.drop();
          this.cb.selected?.(peer,l.secondary);
          this.cb.ready(peer);
        }
      }else if(ok&&a.t==='msg'&&a.p){
        const p=a.p;
        if(this.links.get(peer)!==l&&this.standby.get(peer)!==l)return;
        l.at=Date.now();l.received++;
        if(p.op==='hello'&&p.delivery===1)l.feedback=true;
        if(l.probe&&(!l.proof||p.op==='heartbeat'&&p.echo===l.proof)){
          clearTimeout(l.probe);clearTimeout(l.recheck);l.probe=0;l.proof=undefined;l.waiters=null;
        }
        if(this.book.contacts[peer]?.state==='blocked')return drop();
        if(p.op==='routeSaved'){
          if(l.routeId&&p.routeId===l.routeId){clearTimeout(l.routeTimer);l.routeId='';}
          return;
        }
        if(p.op==='pushRoute'&&valid(p.routeId)&&(p.target||p.off===true)){
          if(this.book.contacts[peer]?.state!=='friend')return;
          // Do not block signaling or voice traffic behind a storage write.
          const saved=this.cb.receive(peer,p);
          saved?.then?.(ok=>{
            if(ok&&!dead&&this.book.contacts[peer]?.state==='friend')l.send({op:'routeSaved',routeId:p.routeId});
          },()=>{});
          return;
        }
        if(p.op==='heartbeat'){
          if(p.probe===true)this.beat(l,false,undefined,valid(p.challenge)?p.challenge:undefined);
          if(this.cb.profile&&this.book.contacts[peer]?.state==='friend'&&
             (p.seenCard===''||valid(p.seenCard))&&p.seenCard!==l.sentCard&&Date.now()-(l.lastRepair||0)>4000){
            l.lastRepair=Date.now();this.sendProfile(peer,l);
          }
          return;
        }
        if(p.op==='friend'&&valid(p.cardId))l.receivedCard=p.cardId;
        if(this.standby.get(peer)===l){
          // Artwork from a second installation must not select it for calls.
          if(p.op==='friend')return this.cb.card?.(peer,p);
          // A reply or an outgoing call can originate on either installation.
          // Only the selected installation can receive a new incoming ring.
          if(p.op==='voice'&&(p.type==='ring'&&!this.cb.busy?.()||
             ['join','joinGroup','redeem'].includes(p.type)&&!this.cb.pending?.(peer)))this.activate(peer,l);
          else if(p.op==='voice'&&p.type!=='ring')return this.cb.voice?.(peer,p,l.secondary);
          else if(!['chat','pushRoute','remove'].includes(p.op))return;
        }
        if(p.op==='voice'&&this.cb.voice)return this.cb.voice(peer,p,l.secondary);
        if(p.op==='resumeFriend')this.cb.ready(peer);
        else if(p.op==='friendRoute')this.cb.paths?.receive(peer,p);
        else if(p.op==='chat'){
          // ACKs and file replies belong to the authenticated sender. The
          // selected installation or Mesh route can change during a commit.
          const reply=packet=>this.book.contacts[peer]?.state==='friend'&&
            (this.links.get(peer)===l||this.standby.get(peer)===l)&&l.send({op:'chat',body:packet});
          reply.path=dc;reply.batch=l.feedback===true;
          this.cb.receive(peer,p,reply,l.secondary);
        }else this.cb.receive(peer,p,undefined,l.secondary);
      }
    };
    let queue=Promise.resolve();
    dc.addEventListener('message',e=>{
      if(typeof e.data!=='string'||e.data.length>65536)return;
      try{
        const a=JSON.parse(e.data)?.pipe?.[tag];
        if(a)queue=queue.then(()=>process(a)).catch(drop);
      }catch{}
    });
    dc.addEventListener('close',drop,{once:true});
    emit({t:'hello',pub:me.pub,n,trail:me.trail,secondary:this.cb.secondary||undefined});
  }
}

window.FrameFriendNetwork=Network;
})();
