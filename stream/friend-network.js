// Shared profile discovery and authenticated friend protocol on desktop and Android.
(()=>{
'use strict';
const {random,to64,decode,encoder,signature,digest,valid,archives}=createFrameProfiles();
// The ordinary address stays compatible with existing accounts. A phone
// enrolled alongside a computer publishes a second address for the same UID.
const streamCode=(id,secondary=false)=>(secondary?'pfa':'pf4')+id;
const tag='screen-friends-v4';
const groupLimit=60*1024;
function groupSize(body){
  if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.op!=='string'||
     !/^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$/.test(body.op))return 0;
  try{
    const json=JSON.stringify(body);
    if(json.length<=groupLimit){
      const n=encoder.encode(json).length;
      if(n<=groupLimit)return n;
    }
  }catch{}
  return 0;
}
class Network {
  constructor(me,book,hooks){
    this.me=me;this.book=book;this.cb=hooks;
    this.links=new Map();this.standby=new Map();this.nextTry=new Map();
    this.groupViews=new Map();this.groupSlots=new Map();
    this.online=false;this.connecting=false;this.destroyed=false;
    this.generation=0;this.channels=new WeakSet();
    this.carriers=new Set();this.dialBudget=new Map();this.manual=new Map();this.repairUntil=new Map();
    // Per-session totals only. No identifiers, message content or disk writes.
    this.quality={checks:0,stalls:0,rerouted:0,blocked:0,retried:0,voice:0,resumed:0,overlap:0,late:0,media:0};
    // Private transport builds must never start legacy discovery, including retries.
    if(hooks.standalone)return;
    this.recover=()=>this.wake(true);
    this.visible=()=>{
      if(document.hidden){if(window.FrameWeb)this.slept=Date.now();return;}
      if(window.FrameAndroid?.foreground!==false){
        if(window.FrameWeb)this.resumeWeb();else this.wake(false);
      }
    };
    if(window.FrameWeb){
      this.resumePage=e=>{if(!document.hidden&&(e.persisted||this.slept||!this.online&&!this.connecting))this.resumeWeb();};
      window.addEventListener('pageshow',this.resumePage);
      window.addEventListener('focus',this.resumePage);
    }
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
      if(this.resumePage){
        window.removeEventListener('pageshow',this.resumePage);
        window.removeEventListener('focus',this.resumePage);
        clearTimeout(this.inviteRetry);
      }
      window.removeEventListener('online',this.recover);
      window.removeEventListener('frameroomactivity',this.visible);
      document.removeEventListener('visibilitychange',this.visible);
    }
    clearInterval(this.timer);clearTimeout(this.retry);clearTimeout(this.timeout);clearTimeout(this.waking);
    for(const link of [...this.standby.values(),...this.links.values()])link.drop();
    this.retire();this.links.clear();this.groupViews.clear();this.groupSlots.clear();
    for(const sdk of this.carriers)sdk.disconnect().catch(()=>{});
    this.carriers.clear();this.manual.clear();this.dialBudget.clear();this.repairUntil.clear();
  }
  retire(){
    clearTimeout(this.timeout);
    const s=this.s;this.s=null;this.connecting=false;this.online=false;
    if(!s)return;
    // A dead discovery socket can still own authenticated RTC transports.
    // Keep just those links until the final channel closes. New handshakes
    // and discovery events are accepted exclusively from the current SDK.
    if(!this.destroyed&&this.carries(s)){
      this.carriers.add(s);
      // Bundled VDO.Ninja 1.6.2 disconnect() also sends BYE to healthy peers.
      // Cancel only its signalling generation, including any reconnect that
      // is still awaiting a socket when the discovery watchdog expires.
      if(typeof s._closeSignalingSocket==='function'&&s._pendingConnectionWaits instanceof Set){
        s._intentionalDisconnect=true;
        ++s._reconnectGeneration;
        clearTimeout(s._reconnectTimer);s._reconnectTimer=null;
        for(const cancel of s._pendingConnectionWaits)cancel();
        const socket=s.signaling;s.signaling=null;
        if(socket)s._closeSignalingSocket(socket).catch(()=>{});
      }
    }
    else s.disconnect().catch(()=>{});
  }
  carries(s){
    for(const collection of [this.links,this.standby])
      for(const link of collection.values())if(link.sdk===s)return true;
    return false;
  }
  release(s){
    if(!this.carriers.has(s)||this.carries(s))return;
    this.carriers.delete(s);s.disconnect().catch(()=>{});
  }
  retryFriend(id){
    if(this.destroyed||this.cb.standalone||!valid(id)||this.book.contacts[id]?.state!=='friend'||
       this.cb.recovering?.(id)||this.cb.mediaActive?.(id))return false;
    const now=Date.now();
    if((this.manual.get(id)||0)>now)return false;
    this.manual.set(id,now+8000);
    const link=this.links.get(id);
    if(link){this.probe(link);return true;}
    if(this.connecting)return true;
    if(!this.online){this.boot();return true;}
    return this.dial(id,true)===true;
  }
  // iOS can thaw an apparently OPEN WebSocket long after the network path
  // vanished. Keep established RTC sessions and replace only stale discovery.
  resumeWeb(invite=false,id){
    if(!window.FrameWeb||this.destroyed||this.cb.standalone||document.hidden)return false;
    const now=Date.now(),slept=this.slept?now-this.slept:0;
    this.slept=0;
    const friend=id&&valid(id)&&this.book.contacts[id]?.state==='friend';
    const old=now-(this.bootAt||0);
    const closed=this.s?.signaling&&this.s.signaling.readyState>1;
    const expired=slept>=15000||closed||this.connecting&&old>=7200;
    if((expired||!this.online&&!this.connecting)&&now>=(this.nextWebBoot||0)){
      this.nextWebBoot=now+4000;
      this.retire();this.boot();
    }
    if(invite){
      if(friend&&(this.focusPeer!==id||now>=(this.focusUntil||0))){
        this.focusPeer=id;this.focusUntil=now+5000;
        const l=this.links.get(id);
        if(l&&!this.cb.mediaActive?.(id)&&!this.cb.recovering?.(id))this.probe(l);
        else if(!l&&this.online)this.dial(id,true);
      }
      if(now<(this.inviteAfter||0))return true;
      this.inviteAfter=now+3800;
      // The invitation may arrive before its contact hint is available.
      // One bounded second chance after a thaw, never a polling loop.
      clearTimeout(this.inviteRetry);
      const sdk=this.s;
      this.inviteRetry=setTimeout(()=>{
        if(this.destroyed||document.hidden||this.cb.busy?.()||this.s!==sdk)return;
        const peer=this.focusUntil>Date.now()?this.focusPeer:null;
        if(peer?this.links.has(peer):this.links.size)return;
        if(this.connecting||!this.online||old>=12000&&!expired){
          this.retire();this.boot();
        }else if(peer)this.dial(peer,true);
      },3100);
    }
    if(!friend||!invite)this.wake(false);
    return true;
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
      // A wake on its own must not disturb a live authenticated channel.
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
  // Only the current, previously admitted voice pair may request this.
  // No general friend lookup, new discovery client or other installation.
  repairLink(id,slot,stillCurrent){
    const sdk=this.s,now=Date.now();
    if(!sdk||!valid(id)||id===this.me.id||typeof slot!=='boolean'||typeof stillCurrent!=='function'||
       (this.repairUntil.get(id)||0)>now)return false;
    const allowed=()=>{
      const r=this.book.contacts[id];
      return !this.destroyed&&!this.cb.standalone&&this.online&&this.s===sdk&&
        this.cb.paths?.mode!=='udp'&&(this.cb.paths?.mode!=='turn'||this.cb.relay)&&(this.cb.paths||!r?.mesh)&&
        r?.state!=='blocked'&&r?.state!=='declined'&&this.cb.pending?.(id)&&
        this.cb.recovering?.(id,slot)&&!this.cb.mediaActive?.(id)&&stillCurrent()===true;
    };
    if(!allowed())return false;
    const l=this.link(id,slot);
    if(l&&(l.peer!==id||l.secondary!==slot||l.probe&&l.probeGeneration===this.generation))return false;
    this.repairUntil.set(id,now+20000);
    if(l?.dc.readyState==='open')return this.probe(l,allowed,true);
    if(l)l.drop();
    return allowed()&&this.dial(id,true,slot)===true;
  }
  probe(l,waiting,repair=false){
    if(!l||this.destroyed)return;
    const directional=!!(l.feedback&&waiting);
    if(l.probe&&l.probeGeneration===this.generation){
      if(!directional||l.callRepair)return;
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
    l.proof=proof;l.callRepair=repair;clearTimeout(l.recheck);
    this.quality.checks++;
    const sent=this.beat(l,true,proof);
    // A full local queue is not evidence of a broken voice route.
    if(repair&&!sent){l.probe=0;l.proof=undefined;l.waiters=null;return false;}
    const probe=l.probe=setTimeout(()=>{
      if(l.probe!==probe||l.probeGeneration!==this.generation)return;
      l.probe=0;l.proof=undefined;l.waiters=null;clearTimeout(l.recheck);
      if(this.destroyed)return;
      if(repair){
        // Do not let a late timeout drop a healthy replacement, a different
        // slot, a revoked pair, or a link being used by resumed media.
        if(this.link(l.peer,l.secondary)!==l||!waiting()||!proof&&l.received!==serial)return;
        this.quality.stalls++;
        l.drop();
        if(waiting())this.dial(l.peer,true,l.secondary);
        return;
      }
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
    },proof&&!repair?1800:6000);
    if(proof)l.recheck=setTimeout(()=>{
      if(!this.destroyed&&l.probe===probe&&l.probeGeneration===this.generation&&pending()&&
         (repair?this.link(l.peer,l.secondary)===l:this.book.contacts[l.peer]?.state==='friend'))this.beat(l,true,proof);
    },repair?2000:700);
    return true;
  }
  // Echo the last greeting seen on this authenticated data channel. A
  // suspended phone can miss a whole change without the socket closing.
  beat(link,probe=false,challenge,echo){
    return link.send?.({op:'heartbeat',probe,challenge,echo,seenCard:this.cb.profile?link.receivedCard||'':undefined});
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
    this.connecting=false;this.nextTry.clear();this.dialBudget.clear();this.status(true);this.refresh();
  }
  async boot(){
    if(this.cb.standalone||this.destroyed||this.connecting||this.online)return;
    clearTimeout(this.retry);
    this.retire();this.connecting=true;this.bootAt=Date.now();this.nextTry.clear();this.status(false);
    let s;
    try{
      s=this.s=new VDONinjaSDK({forceTURN:this.cb.relay,...this.cb.paths?{stunServers:this.cb.relay?[]:[{urls:'stun:www.turn.vdo.ninja:3478'}]}:{},host:'wss://wss.vdo.ninja',salt:'vdo.ninja',debug:false});
      const on=(ev,fn)=>s.addEventListener(ev,e=>{if(s===this.s)fn(e.detail);});
      on('dataChannelOpen',d=>this.channel(s,d));
      on('connectionFailed',()=>{if(this.cb.relay)this.cb.failed();});
      on('reconnecting',()=>{this.status(false,'retry');this.watch(s);});
      on('reconnected',()=>this.ready());
      // A terminal SDK may still finish an old publish/reconnect promise.
      // Detach its discovery callbacks now, preserving only verified links.
      const terminal=()=>{this.retire();this.restart(true);};
      on('reconnectFailed',terminal);
      on('disconnected',d=>{if(!d?.willReconnect)terminal();});
      // Includes the WebSocket handshake and publication. Old promises can
      // settle after a network change and must not unlock a newer attempt.
      this.watch(s);
      await s.connect();
      if(this.s!==s)return;
      await s.publish(new MediaStream(),{streamID:streamCode(this.me.id,this.cb.secondary)});
      if(this.s===s)this.ready();
    }catch{if(!s||this.s===s)this.restart();}
  }
  restart(exhausted=false){
    if(this.destroyed)return;
    clearTimeout(this.timeout);clearTimeout(this.retry);
    if(!this.links.size)this.retire();
    this.connecting=false;this.status(false,'retry');
    const retry=this.retry=setTimeout(()=>{
      if(this.retry!==retry)return;
      // Allow one grace interval for a still-reconnecting SDK. A terminal
      // failure must not loop forever merely because a friend is connected.
      if(!exhausted&&this.links.size&&this.s)return this.restart(true);
      this.boot();
    },8000);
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
    const now=Date.now(),period=27000+Math.random()*4200;
    // Bring only the first cold retry forward. The following one stays on
    // its original two-period budget, without continuous faster polling.
    const r=this.book.contacts[id];
    if(slot===undefined&&!until&&(r?.state==='sent'||!immediate&&
       (r?.state==='friend'||r?.state==='incoming'))){
      this.dialBudget.set(id,now+2*period);
      this.nextTry.set(id,now+8100+Math.random()*1100);
    }else{
      this.nextTry.set(id,Math.max(now+period,this.dialBudget.get(id)||0));
      this.dialBudget.delete(id);
    }
    const view=secondary=>this.s.view(streamCode(id,secondary),{audio:false,video:false,downloads:false}).catch(()=>{});
    if(slot!==undefined){view(slot);return true;}
    view(false);
    // Phones also dial out. Look up the extra slot for new requests, known
    // two-device friends and phone-to-phone recovery without a running PC.
    if(this.cb.secondary||r?.multiple||r?.state==='sent')view(true);
    return true;
  }
  // Group membership grants no contact privileges. Check local membership
  // on every operation, including delayed replies on a standby installation.
  groupAllowed(id){
    if(this.destroyed||this.cb.standalone||!valid(id)||id===this.me.id||
       this.cb.paths?.mode==='udp'||this.cb.paths?.mode==='turn'&&!this.cb.relay||
       ['blocked','declined'].includes(this.book.contacts[id]?.state))return false;
    try{return this.cb.groups?.allowed(id)===true;}catch{return false;}
  }
  groupLink(id,link=this.links.get(id)){
    if(!link||link.peer!==id||link.dc.readyState!=='open'||this.link(id,link.secondary)!==link||
       !this.groupAllowed(id))return;
    if(this.cb.relay){try{if(link.pc.getConfiguration().iceTransportPolicy!=='relay')return;}catch{return;}}
    return link;
  }
  touchGroup(id,link){
    if(this.book.contacts[id])return;
    link.groupAt=Date.now();
    // Remember only the authenticated installation bit, in memory. After a
    // quiet connection expires a message can still reach a paired phone.
    if(this.links.get(id)===link&&this.groupSlots.get(id)!==link.secondary){
      if(this.groupSlots.size>=64)this.groupSlots.delete(this.groupSlots.keys().next().value);
      this.groupSlots.set(id,link.secondary);
    }
  }
  retainGroup(id,link){
    if(!this.groupLink(id,link))return false;
    this.touchGroup(id,link);
    return true;
  }
  groupReady(id,link){
    if(this.retainGroup(id,link)){
      try{this.cb.groups.ready(id)?.catch?.(()=>{});}catch{}
    }
  }
  groupSend(id,body,link=this.links.get(id)){
    if(!this.groupLink(id,link)||!groupSize(body)||!link.send({op:'group',body}))return false;
    this.touchGroup(id,link);
    return true;
  }
  groupReceive(id,link,body){
    if(!this.groupLink(id,link))return;
    const size=groupSize(body);
    if(!size)return;
    const now=Date.now();
    // Inline photos and user-requested files have different chunk sizes.
    // Keep both separate from signed manifests and other control traffic.
    // Do not delay voice/identity setup behind an asynchronous commit.
    if(!link.groupRate||now-link.groupRate.at>=1000||now<link.groupRate.at)
      link.groupRate={at:now,parts:0,bytes:0,control:0};
    const rate=link.groupRate;
    const chunk=(body.op==='part'||body.op==='chunk'||body.op==='channelFile'&&body.kind==='part')&&
      valid(body.tag)&&typeof body.data==='string'&&body.data.length<=16384&&size<=18432;
    if(chunk){if(++rate.parts>4096)return;}
    else if(++rate.control>96||(rate.bytes+=size)>2*1024*1024)return;
    this.touchGroup(id,link);
    const reply=data=>this.groupSend(id,data,link);
    reply.path=link.dc;
    try{this.cb.groups.receive(id,body,reply)?.catch?.(()=>{});}catch{}
  }
  // Only a permitted, explicit request starts one data-only lookup. Never
  // displace a friend, a verified voice installation, or their discovery.
  groupDial(id,preferred){
    if(!this.groupAllowed(id)||!this.online||!this.s||this.links.has(id)||this.standby.has(id)||
       this.book.contacts[id]||this.cb.mediaActive?.(id)||this.cb.recovering?.(id)||
       preferred!==undefined&&typeof preferred!=='boolean')return false;
    const old=this.groupViews.get(id),now=Date.now();
    if(old&&old.until>now||!old&&this.groupViews.size>=32)return false;
    // An exact voice slot takes precedence. Without a verified hint only
    // a linked phone can try the second slot on a later explicit attempt.
    const slot=preferred??this.groupSlots.get(id)??!!(old&&this.cb.secondary&&!old.slot&&!this.cb.pending?.(id));
    if(old&&old.slot!==slot&&this.cb.pending?.(id))return false;
    if(old&&old.slot!==slot)this.stopGroupView(id);
    this.groupViews.set(id,{slot,sdk:this.s,until:now+30000});
    this.s.view(streamCode(id,slot),{audio:false,video:false,downloads:false}).catch(()=>{});
    return true;
  }
  stopGroupView(id){
    const view=this.groupViews.get(id);
    if(!view||this.link(id,view.slot))return;
    this.groupViews.delete(id);
    if(view.sdk===this.s&&!this.cb.pending?.(id)&&
       !['friend','sent','incoming'].includes(this.book.contacts[id]?.state))
      view.sdk.stopViewing?.(streamCode(id,view.slot));
  }
  sweepGroups(now){
    for(const id of this.groupSlots.keys()){
      if(this.book.contacts[id]||!this.groupAllowed(id))this.groupSlots.delete(id);
    }
    for(const [id,view] of this.groupViews){
      if(view.sdk!==this.s||this.book.contacts[id]?.state==='friend'){this.groupViews.delete(id);continue;}
      if(!this.cb.pending?.(id)&&!this.link(id,view.slot)&&(!this.groupAllowed(id)||now>view.until+30000))this.stopGroupView(id);
    }
    for(const collection of [this.standby,this.links])for(const [id,l] of collection){
      if(l.groupAt===undefined||this.cb.pending?.(id)||this.cb.mediaActive?.(id)||this.cb.recovering?.(id))continue;
      if(['friend','sent','incoming'].includes(this.book.contacts[id]?.state)){delete l.groupAt;continue;}
      if(this.groupAllowed(id)&&now-l.groupAt<(l.dc.bufferedAmount?180000:120000))continue;
      l.drop();this.stopGroupView(id);
    }
  }
  forget(id){
    this.standby.get(id)?.drop();this.links.get(id)?.drop();this.stopGroupView(id);this.groupSlots.delete(id);
    this.manual.delete(id);this.dialBudget.delete(id);this.nextTry.delete(id);this.repairUntil.delete(id);
  }
  activate(id,link){
    this.standby.delete(id);
    const old=this.links.get(id);
    if(old&&old!==link)this.standby.set(id,old);
    this.links.set(id,link);
    this.cb.selected?.(id,link.secondary);
    this.cb.ready(id);this.groupReady(id,link);
    this.cb.portraits?.change(id);
  }
  refresh(){
    if(this.destroyed)return;
    const now=Date.now();
    if(this.cb.groups)this.sweepGroups(now);
    for(const [id,until] of this.repairUntil)if(now>=until)this.repairUntil.delete(id);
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
      if(!l.probe&&!this.cb.mediaActive?.(id)&&!this.cb.recovering?.(id)&&
         (now-l.at>28500||l.pc.connectionState==='failed'||l.pc.connectionState==='disconnected')){
        this.probe(l);l.lastBeat=now;
      }
      if(l.retryProfile)this.sendProfile(id,l);
      if(l.retryPresence&&this.book.contacts[id]?.state==='friend')this.cb.presence(id);
      // Some WebViews expose the selected pair a little after SCTP opens.
      if(l.hd)this.cb.portraits?.change(id);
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
    if(payload.op==='pushRoute'&&(payload.target||payload.off||payload.web===true)){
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
    const authorized=()=>!this.destroyed&&(s===this.s||ok&&this.carriers.has(s)&&
      (this.links.get(peer)===l||this.standby.get(peer)===l));
    const emit=data=>{
      // Keep a small reserve for membership revocation and teardown.
      const p=data.p;
      const control=p?.op==='voice'&&['members','sync','handoff','end','leave'].includes(p.type);
      // File traffic can fill the ordinary buffer. Keep a small lane for
      // short handshake/receipt packets below the teardown reserve.
      const urgent=p?.op==='voice'&&(['ring','ringing','accept','check','confirm','ready','ice','decline','busy','rosterAck'].includes(p.type)||
        (p.type==='offer'||p.type==='answer')&&p.sdp?.length<=8192)||
        p?.op==='pushRoute'&&(p.wakeCheck||p.wakeReply||p.wakeAnswered)||
        p?.op==='heartbeat'&&(p.challenge||p.echo)||
        p?.op==='group'&&['ack','reject'].includes(p.body?.op)||
        p?.op==='chat'&&(['ack','reject'].includes(p.body?.op)||
          p.body?.op==='begin'&&p.body.body?.kind==='message'&&!p.body.body.file&&p.body.body.text?.length<=3000);
      if(dead||dc.readyState!=='open'||dc.bufferedAmount>(control?163840:urgent?147456:131072)||!authorized())return false;
      try{dc.send(JSON.stringify({pipe:{[tag]:data}}));return true;}catch{return false;}
    };
    const drop=()=>{
      if(dead)return;dead=true;clearTimeout(deadline);clearTimeout(l.probe);clearTimeout(l.recheck);l.probe=0;l.waiters=null;clearTimeout(l.routeTimer);
      l.ice?.removeEventListener?.('selectedcandidatepairchange',pairChanged);
      if(l.hd)pc.removeEventListener?.('connectionstatechange',pairChanged);
      const selected=this.links.get(peer)===l,backup=this.standby.get(peer)===l;
      if(backup)this.standby.delete(peer);
      if((selected||backup)&&!this.destroyed)this.cb.lost?.(peer,l.secondary,dc);
      if(peer&&this.links.get(peer)===l){
        this.links.delete(peer);this.nextTry.delete(peer);
        this.cb.portraits?.change(peer);
        const next=this.standby.get(peer);
        if(next&&!this.destroyed&&(this.book.contacts[peer]?.state==='friend'||this.cb.pending?.(peer)||this.groupAllowed(peer))&&next.dc.readyState==='open'){
          this.activate(peer,next);
          if(this.book.contacts[peer]?.state==='friend')next.send({op:'resumeFriend'});
        }else if(!this.destroyed)this.cb.gone(peer);
      }
      if(dc.readyState==='open')dc.close();
      if(pc.connectionState!=='closed')pc.close();
      this.release(s);
    };
    const l={sdk:s,dc,pc,received:0,at:Date.now(),lastBeat:Date.now(),send:p=>ok&&emit({t:'msg',p}),drop};
    const pairChanged=()=>{if(!dead&&this.links.get(peer)===l)this.cb.portraits?.change(peer);};
    const deadline=setTimeout(()=>{if(!ok)drop();},18000);
    const bytes=(...a)=>encoder.encode(JSON.stringify([tag,...a]));
    const process=async a=>{
      if(dead||!authorized()||!a||typeof a!=='object')return;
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
        const lookup=this.groupViews.get(peer);
        if(lookup?.sdk===s&&lookup.slot===l.secondary&&d.type==='viewer'&&!this.book.contacts[peer]&&
           !this.cb.pending?.(peer)&&!this.groupAllowed(peer))return drop();
        clearTimeout(deadline);ok=true;l.peer=peer;
        const prev=this.links.get(peer),spare=this.standby.get(peer);
        const same=prev?.secondary===l.secondary?prev:spare;
        const preferred=(peer>me.id?'viewer':'publisher')===d.type;
        if(same&&same.dc!==dc&&same.dc.readyState==='open'&&!preferred){
          const suspect=Date.now()-same.at>28500||['failed','disconnected'].includes(same.pc.connectionState);
          if(!suspect||this.cb.mediaActive?.(peer)||this.cb.recovering?.(peer))return drop();
        }
        this.dialBudget.delete(peer);this.manual.delete(peer);
        this.nextTry.delete(peer);
        // No profile, discovery or Mesh extension. Earlier peers ignore
        // the optional capability on the existing authenticated hello.
        l.send({op:'hello',delivery:1,hd:this.cb.portraits?1:undefined});
        if(prev&&prev.secondary!==l.secondary){
          if(spare){this.standby.delete(peer);spare.drop();}
          if(!l.secondary&&!this.cb.busy?.())this.activate(peer,l);
          else{
            this.standby.set(peer,l);
            this.sendProfile(peer,l);
            this.cb.extraReady?.(peer);
            if(this.book.contacts[peer]?.state==='friend'){
              this.cb.presence(peer);this.cb.shareRoute?.(peer);
            }else if(this.groupAllowed(peer))l.groupAt=Date.now();
          }
        }else{
          this.links.set(peer,l);
          if(prev&&prev.dc!==dc)prev.drop();
          this.cb.selected?.(peer,l.secondary);
          this.cb.ready(peer);this.groupReady(peer,l);
          this.cb.portraits?.change(peer);
        }
      }else if(ok&&a.t==='msg'&&a.p){
        const p=a.p;
        if(this.links.get(peer)!==l&&this.standby.get(peer)!==l)return;
        l.at=Date.now();l.received++;
        if(p.op==='hello'&&p.delivery===1){
          l.feedback=true;
          if(this.cb.portraits&&p.hd===1&&!l.hd){
            l.hd=true;
            l.ice=pc.sctp?.transport?.iceTransport;
            l.ice?.addEventListener?.('selectedcandidatepairchange',pairChanged);
            pc.addEventListener?.('connectionstatechange',pairChanged);
            pairChanged();
          }
        }
        if(l.probe&&(!l.proof||p.op==='heartbeat'&&p.echo===l.proof)){
          clearTimeout(l.probe);clearTimeout(l.recheck);l.probe=0;l.proof=undefined;l.waiters=null;
        }
        if(this.book.contacts[peer]?.state==='blocked')return drop();
        if(p.op==='group')return this.groupReceive(peer,l,p.body);
        if(p.op==='portraitHD'){
          if(l.hd&&this.links.get(peer)===l&&this.book.contacts[peer]?.state==='friend')
            this.cb.portraits?.receive(peer,l,p.data);
          return;
        }
        if(this.cb.portraits&&(p.op==='friend'||p.op==='presence')){
          // Presence belongs to this installation, not its standby peer.
          l.hdVisible=['online','away','dnd'].includes(p.presence);
          pairChanged();
        }
        if(p.op==='routeSaved'){
          if(l.routeId&&p.routeId===l.routeId){clearTimeout(l.routeTimer);l.routeId='';}
          return;
        }
        if(p.op==='pushRoute'&&valid(p.routeId)&&(p.target||p.off===true||p.web===true)){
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
        if(p.op==='voice')return this.cb.voice?.(peer,p,l.secondary);
        if(p.op==='resumeFriend')this.cb.ready(peer);
        else if(p.op==='friendRoute')this.cb.paths?.receive(peer,p);
        else if(p.op==='chat'){
          if(this.book.contacts[peer]?.state!=='friend')return;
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
