// A private rendezvous for one invitation or one saved pair. This adapter
// never sees a profile, a message, a microphone track or an unsealed packet.
(()=>{
 'use strict';
 if(window.frameRoomHybrid!==true||window.frameRoomMeshOnly===true)return;
 const digest=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,'0')).join('');
 async function inspect(pc,relay){
  const mine=FrameCallSecurity.fingerprint(pc.localDescription?.sdp);
  const other=FrameCallSecurity.fingerprint(pc.remoteDescription?.sdp);
  if(!mine||!other||mine===other||relay&&pc.getConfiguration().iceTransportPolicy!=='relay')throw Error();
  await FrameCallSecurity.verifyTransport(pc.sctp?.transport,other,pc);
  const reports=await pc.getStats();
  const transport=[...reports.values()].find(r=>r.type==='transport'&&r.selectedCandidatePairId);
  const pair=reports.get(transport?.selectedCandidatePairId);
  const local=reports.get(pair?.localCandidateId),remote=reports.get(pair?.remoteCandidateId);
  if(relay&&local?.candidateType!=='relay')throw Error();
  const turn=local?.candidateType==='relay'||remote?.candidateType==='relay';
  return {binding:await digest(['FrameRoom DTLS 1',...[mine,other].sort()].join('/')),
   route:turn?'WebRTC · TURN':local&&remote?'WebRTC · напрямую':'WebRTC',
   localRelay:local?.candidateType==='relay'};
 }
 function open({material,viewer,relay,preferTcp,cellular,allowed,ready,receive,lost,progress,delay}){
  let stopped=false,sdk=null,channel=null,voice=null,opening=false,timer,watch,retries=0,hadPeer=false;
  const live=s=>!stopped&&sdk===s&&allowed();
  function reset(){
   clearTimeout(timer);clearTimeout(watch);
   const old=sdk;sdk=channel=null;opening=false;
   voice?.close();voice=null;
   if(old)old.disconnect().catch(()=>{});
  }
  function close(){stopped=true;reset();}
  function retry(s){
   if(stopped||sdk!==s)return;
   if(channel){close();lost();return;}
   reset();
   if(!allowed())return close();
   progress('retry');
   timer=setTimeout(connect,Math.min(12000,1300*2**Math.min(4,retries++)));
  }
  async function attach(s,d){
   if(!live(s)||d.type!==(viewer?'viewer':'publisher'))return;
   const c=s.connections.get(d.uuid)?.[d.type],dc=c?.dataChannel,pc=c?.pc;
   if(!pc||!dc||dc.readyState!=='open'||dc===channel)return;
   if(opening||channel){pc.close();return;}
   opening=true;
   try{
    const info=await inspect(pc,relay||s.forceTURN);
    if(!live(s)||dc.readyState!=='open')return retry(s);
    clearTimeout(watch);
    channel=dc;
    // Keep stale voice samples out of the ordered chat queue. The fixed
    // negotiated stream belongs to this one authenticated SCTP association.
    try{
     voice=pc.createDataChannel('fr-voice-1',{id:64,negotiated:true,ordered:false,maxRetransmits:0});
     voice.binaryType='arraybuffer';
     voice.onmessage=e=>{
      if(!live(s)||channel!==dc||!(e.data instanceof ArrayBuffer)||e.data.byteLength!==561)return;
      const bytes=new Uint8Array(e.data);
      if(bytes[4]===5)receive(btoa(String.fromCharCode(...bytes)));
     };
    }catch{voice=null;}
    dc.addEventListener('close',()=>retry(s));
    dc.addEventListener('message',e=>{
     if(!live(s)||channel!==dc||typeof e.data!=='string'||e.data.length>1650)return;
     let wire;
     try{wire=JSON.parse(e.data)?.pipe?.fru2;}catch{return;}
     if(typeof wire==='string'&&/^[A-Za-z0-9_-]{44,1600}$/.test(wire))receive(wire);
    });
    ready(info);
   }catch{retry(s);}
  }
  async function connect(){
   if(stopped||!allowed())return close();
   let s;
   try{
    // Distinct domains. Neither the original capability nor the SDK
    // password is used as the externally visible rendezvous name.
    const [name,password]=await Promise.all(['stream','password'].map(label=>
     digest('FrameRoom VDO 1/'+label+'/'+material)));
    if(stopped||!allowed())return close();
    const streamID='frm'+name.slice(0,40);

    // A viewer can start before its publisher after a simultaneous restart.
    // Missing discovery is not evidence that the direct ICE path failed.
    const tcp=preferTcp&&(hadPeer||relay)&&retries%3===1;
    const force=relay||cellular&&hadPeer&&retries%3!==0;
    s=sdk=new VDONinjaSDK({host:'wss://wss.vdo.ninja',salt:'vdo.ninja',password,
     forceTURN:force,stunServers:force?[]:[{urls:'stun:www.turn.vdo.ninja:3478'}],debug:false});
    // This bundled SDK consults forceTcpMode when selecting TURN entries.
    // Retry a stalled mobile handshake through the SDK's TLS relay.
    s.forceTcpMode=tcp;
    s.addEventListener('connectionRecovering',()=>{if(live(s)&&!channel)retry(s);});
    s.addEventListener('peerConnected',()=>{
     if(live(s)&&!channel){hadPeer=true;clearTimeout(watch);watch=setTimeout(()=>retry(s),10000);}
    });
    s.addEventListener('dataChannelOpen',e=>attach(s,e.detail));
    s.addEventListener('disconnected',()=>{if(!channel)retry(s);});
    s.addEventListener('connectionFailed',()=>{if(!channel)retry(s);});
    progress('connecting');
    watch=setTimeout(()=>retry(s),14000);
    await s.connect();
    if(!live(s))return;
    progress('signal');
    if(viewer)await s.view(streamID,{audio:false,video:false,downloads:false});
    else await s.publish(new MediaStream(),{streamID});
    if(!live(s)||channel)return;
    // A viewer may precede its publisher. A stalled offer is never a
    // successful connection. Refresh publisher registration less often.
    clearTimeout(watch);
    watch=setTimeout(()=>retry(s),viewer?(window.frameRoomFriends?7500:17000):85000);
   }catch{if(!stopped)retry(s||null);}
  }
  timer=setTimeout(connect,delay);
  return {close,audio(wire){
   if(!voice||voice.readyState!=='open')return this.send(wire);
   if(stopped||!allowed()||voice.bufferedAmount>2244)return false;
   try{
    const raw=atob(wire.replaceAll('-','+').replaceAll('_','/'));
    voice.send(Uint8Array.from(raw,c=>c.charCodeAt(0)));
    return true;
   }catch{return false;}
  },send(wire){
   if(stopped||!allowed()||!channel||channel.readyState!=='open'||channel.bufferedAmount>65536)return false;
   // Never call sendData with signaling fallback, even on congestion.
   try{channel.send(JSON.stringify({pipe:{fru2:wire}}));return true;}catch{return false;}
  }};
 }
 window.FrameMeshVdo=Object.freeze({open});
})();
