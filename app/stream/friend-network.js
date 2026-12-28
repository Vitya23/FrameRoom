// Shared profile discovery and authenticated friend protocol on desktop and Android.
(()=>{
'use strict';
const {random,to64,decode,encoder,signature,digest,valid,archives}=createFrameProfiles();
const streamCode=id=>'pf4'+id;
const tag='screen-friends-v4';
class Network {
  constructor(me,book,hooks){
    this.me=me;this.book=book;this.cb=hooks;
    this.links=new Map();this.nextTry=new Map();
    this.online=false;this.connecting=false;this.destroyed=false;
    // Private transport builds must never start legacy discovery, including retries.
    if(hooks.standalone)return;
    this.recover=()=>this.wake(false);
    this.visible=()=>{if(!document.hidden&&window.FrameAndroid?.foreground!==false)this.wake(false);};
    window.addEventListener('online',this.recover);
    window.addEventListener('frameroomactivity',this.visible);
    document.addEventListener('visibilitychange',this.visible);
    if(hooks.paths)this.unwatch=window.FrameConnect?.network(e=>{
      const key=JSON.stringify([e.network,e.vpnTransport,e.mobileState,e.dialVpn,e.blocked,e.resumeList]);
      const changed=this.networkKey!==undefined&&this.networkKey!==key;
      this.networkKey=key;
      if(changed&&e.network!=='offline')this.wake(true);
    });
    this.boot();this.timer=setInterval(()=>this.refresh(),4800);
  }
  close(){
    this.destroyed=true;this.unwatch?.();this.cb.paths?.close();
    if(this.recover){
      window.removeEventListener('online',this.recover);
      window.removeEventListener('frameroomactivity',this.visible);
      document.removeEventListener('visibilitychange',this.visible);
    }
    clearInterval(this.timer);clearTimeout(this.retry);clearTimeout(this.timeout);clearTimeout(this.waking);
    for(const link of [...this.links.values()])link.drop();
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
    this.waking=setTimeout(()=>{
      const moved=this.changed;this.changed=false;
      // Never replace an SDK carrying a live authenticated data channel.
      if(!this.links.size&&(moved||!this.online&&!this.connecting)){
        this.retire();this.boot();
      }else if(this.online){this.nextTry.clear();this.refresh();}
    },350);
  }
  watch(s){
    clearTimeout(this.timeout);
    this.timeout=setTimeout(()=>{if(this.s===s)this.restart();},15000);
  }
  ready(){
    clearTimeout(this.timeout);clearTimeout(this.retry);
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
      await s.publish(new MediaStream(),{streamID:streamCode(this.me.id)});
      if(this.s===s)this.ready();
    }catch{if(!s||this.s===s)this.restart();}
  }
  restart(){
    if(this.destroyed)return;
    clearTimeout(this.timeout);clearTimeout(this.retry);
    if(!this.links.size)this.retire();
    this.connecting=false;this.status(false,'retry');
    this.retry=setTimeout(()=>this.boot(),8000);
  }
  dial(id,immediate=false){
    if(!valid(id)||id===this.me.id||(!this.cb.paths&&this.book.contacts[id]?.mesh)||!this.online||this.links.has(id))return;
    const until=this.nextTry.get(id)||0;
    if(until>Date.now()&&!immediate)return;
    this.nextTry.set(id,Date.now()+27000+Math.random()*4200);
    this.s.view(streamCode(id),{audio:false,video:false,downloads:false}).catch(()=>{});
    return true;
  }
  refresh(){
    if(this.destroyed)return;
    const now=Date.now();
    for(const [id,l] of this.links){
      if(l.dc.readyState!=='open'||now-l.at>95000){l.drop();continue;}
      if(l.retryPresence&&this.book.contacts[id]?.state==='friend')this.cb.presence(id);
      if(now-l.lastBeat>18500){l.send({op:'heartbeat'});l.lastBeat=now;}
    }
    for(const [id,r] of Object.entries(this.book.contacts)){
      if(!this.cb.paths&&r.mesh||r.state==='blocked'||r.state==='declined')continue;
      if(!this.links.has(id)){
        if(r.state==='sent'||r.state==='friend'||r.state==='incoming')this.dial(id);
      }else if(r.state==='sent'&&now-(r.requestAt||0)>45000)this.cb.ready(id);
    }
  }
  send(id,payload){return this.links.get(id)?.send(payload)===true;}
  channel(s,d){
    const c=s.connections.get(d.uuid)?.[d.type],dc=c?.dataChannel,pc=c?.pc;
    if(!dc||!pc||dc.readyState!=='open')return;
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
      const control=data.p?.op==='voice'&&['members','sync','handoff','end','leave'].includes(data.p.type);
      if(dead||dc.readyState!=='open'||dc.bufferedAmount>(control?163840:131072)||s!==this.s)return false;
      try{dc.send(JSON.stringify({pipe:{[tag]:data}}));return true;}catch{return false;}
    };
    const drop=()=>{
      if(dead)return;dead=true;clearTimeout(deadline);
      if(peer&&this.links.get(peer)===l){
        this.links.delete(peer);this.nextTry.delete(peer);this.cb.gone(peer);
      }
      if(dc.readyState==='open')dc.close();
      if(pc.connectionState!=='closed')pc.close();
    };
    const l={dc,pc,at:Date.now(),lastBeat:Date.now(),send:p=>ok&&emit({t:'msg',p}),drop};
    const deadline=setTimeout(()=>{if(!ok)drop();},18000);
    const bytes=(...a)=>encoder.encode(JSON.stringify([tag,...a]));
    const process=async a=>{
      if(dead||s!==this.s||!a||typeof a!=='object')return;
      if(a.t==='hello'&&!peer){
        if(!valid(a.n)||typeof a.pub!=='string'||a.pub.length>115)return drop();
        // Check the actual transport of the authenticated control channel.
        // Use the peer's advertised identity only after the checks below.
        await FrameCallSecurity.verifyTransport(pc.sctp?.transport,theirs.replaceAll(':',''),pc);
        if(dead||s!==this.s)return;
        const raw=decode(a.pub);
        peer=await digest(raw);nonce=a.n;
        if(peer===me.id||(!this.cb.paths&&this.book.contacts[peer]?.mesh)||this.book.contacts[peer]?.state==='blocked')return drop();
        if(d.type==='viewer'&&d.streamID!==streamCode(peer))return drop();
        key=await archives.verifier(peer,a.pub,a.trail);
        if(dead||s!==this.s)return;
        const proof=await crypto.subtle.sign(signature,me.key,bytes(me.id,peer,n,nonce,mine,theirs));
        emit({t:'proof',sig:to64(proof)});
      }else if(a.t==='proof'&&peer&&key&&!ok){
        if(typeof a.sig!=='string'||a.sig.length>128||
           !await crypto.subtle.verify(signature,key,decode(a.sig),bytes(peer,me.id,nonce,n,theirs,mine))){this.cb.alert();return drop();}
        if(dead||s!==this.s||this.book.contacts[peer]?.state==='blocked')return drop();
        clearTimeout(deadline);ok=true;
        const prev=this.links.get(peer);
        const preferred=(peer>me.id?'viewer':'publisher')===d.type;
        if(prev&&prev.dc!==dc&&prev.dc.readyState==='open'&&!preferred){drop();return;}
        this.links.set(peer,l);
        if(prev&&prev.dc!==dc)prev.drop();
        this.nextTry.delete(peer);
        l.send({op:'hello'});this.cb.ready(peer);
      }else if(ok&&a.t==='msg'&&a.p&&this.links.get(peer)===l){
        l.at=Date.now();if(a.p.op==='friendRoute')this.cb.paths?.receive(peer,a.p);
        else if(a.p.op!=='heartbeat')this.cb.receive(peer,a.p);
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
    emit({t:'hello',pub:me.pub,n,trail:me.trail});
  }
}

window.FrameFriendNetwork=Network;
})();
