// WebRTC owns DTLS, certificate validation, SRTP keys and media encryption.
// Here we check the endpoint for the authenticated FrameRoom session once
// at connection time. No JS runs on audio samples or encoded video frames.
(()=>{
'use strict';
const hex=buf=>Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
const sha256=bytes=>crypto.subtle.digest('SHA-256',bytes).then(hex);
const normalize=text=>text.replaceAll(':','').toLowerCase();
const format=/^a=fingerprint:sha-256 ((?:[0-9a-f]{2}:){31}[0-9a-f]{2})$/i;

// The FrameRoom endpoints use a single WebRTC certificate for every
// section of a connection. Accept session-level or media-level SDP.
function fingerprint(sdp){
  if(typeof sdp!=='string')return '';
  let expected='',session=false,media=false,found=false;
  for(const line of sdp.split(/\r?\n/)){
    if(/^m=/i.test(line)){
      if(media&&!found)return '';
      media=true;found=session;continue;
    }
    if(!/^a=fingerprint:/i.test(line))continue;
    const match=format.exec(line);
    if(!match)return '';
    const value=normalize(match[1]);
    if(expected&&expected!==value)return '';
    expected=value;found=true;
    if(!media)session=true;
  }
  return media&&found?expected:'';
}

// A connected peer or an open data channel can be reported before the
// corresponding DTLS transport has published its own state. Only wait for
// a transition. The caller must still check liveness and verify the current
// transport and certificate, even after a timeout or a close.
function pendingTransport(pc,transports,current){
  const pending=t=>t?.state==='new'||t?.state==='connecting';
  const waiting=[...new Set(transports.filter(pending))];
  if(!waiting.length)return;
  return new Promise(resolve=>{
    const finish=()=>{
      clearTimeout(timer);
      for(const t of waiting)t.removeEventListener('statechange',check);
      pc.removeEventListener?.('connectionstatechange',check);
      resolve();
    };
    const check=()=>{
      if(!current()||!waiting.some(pending)||waiting.some(t=>t.state==='closed'||t.state==='failed'))finish();
    };
    const timer=setTimeout(finish,450);
    for(const t of waiting)t.addEventListener('statechange',check);
    pc.addEventListener?.('connectionstatechange',check);
    check();
  });
}

// Some WebViews retain the initial "connecting" value even after the
// native DTLS transport is connected. Require direct certificate evidence
// AND a connected report bound to both authenticated endpoints. No stream
// may be selected by guessing between multiple transport reports.
async function verifiedLiveTransport(t,expected,pc){
  const matches=()=>pc.connectionState==='connected'&&
    (t.state==='connecting'||t.state==='connected')&&
    ['connected','completed'].includes(t.iceTransport?.state)&&
    fingerprint(pc.remoteDescription?.sdp)===expected;
  if(!matches())return false;
  const leaf=t.getRemoteCertificates?.()[0];
  if(!leaf?.byteLength||await sha256(leaf)!==expected)return false;
  const stats=await pc.getStats();
  if(!matches())return false;
  const transports=[...stats.values()].filter(r=>r.type==='transport');
  if(transports.length!==1)return false;
  const r=transports[0],pair=stats.get(r.selectedCandidatePairId);
  if(r.dtlsState!=='connected'||!r.dtlsCipher||pair?.type!=='candidate-pair'||
     pair.transportId!==r.id||pair.state!=='succeeded'||pair.nominated!==true)return false;
  const tracks=pc.getTransceivers();
  if(tracks.length){
    if(!r.srtpCipher||tracks.some(tx=>tx.sender.transport!==t||tx.receiver.transport!==t))return false;
  }else if(pc.sctp?.transport!==t||pc.sctp.state!=='connected')return false;
  const bound=(id,value)=>{
    const c=stats.get(id);
    return !!value&&c?.type==='certificate'&&c.fingerprintAlgorithm?.toLowerCase()==='sha-256'&&
      normalize(c.fingerprint)===value;
  };
  return bound(r.remoteCertificateId,expected)&&bound(r.localCertificateId,fingerprint(pc.localDescription?.sdp));
}

// Match the remote leaf certificate to the authenticated SDP. Older
// engines may expose it through the standard certificate report only.
async function verifyTransport(transport,expected,pc){
  if(expected&&transport?.state==='connecting'&&pc?.connectionState==='connected'){
    if(!await verifiedLiveTransport(transport,expected,pc))throw Error('DTLS not connected');
    return;
  }
  if(!expected||transport?.state!=='connected')throw Error('DTLS not connected');
  let actual='';
  if(typeof transport.getRemoteCertificates==='function'){
    const [leaf]=transport.getRemoteCertificates();
    if(leaf?.byteLength)actual=await sha256(leaf);
  }
  if(!actual){
    const stats=await pc.getStats();
    const active=[...stats.values()].filter(s=>s.type==='transport'&&s.dtlsState==='connected');
    if(active.length!==1)throw Error('Ambiguous certificate report');
    const cert=stats.get(active[0].remoteCertificateId);
    if(cert?.type==='certificate'&&cert.fingerprintAlgorithm?.toLowerCase()==='sha-256')
      actual=normalize(cert.fingerprint);
  }
  if(!actual||actual!==expected||transport.state!=='connected')throw Error('DTLS identity mismatch');
}

async function code(kind,sid,entries){
  // These are public comparison strings, never authentication tokens or keys.
  const input=JSON.stringify(['FrameRoom call verification v1',kind,sid,entries.slice().sort()]);
  const digest=await sha256(new TextEncoder().encode(input));
  return digest.slice(0,32).toUpperCase().match(/.{4}/g).join(' ');
}
async function verifyMedia(pc,self,id,sid,remote,video){
  const mine=fingerprint(pc.localDescription?.sdp);
  if(!mine||!remote||fingerprint(pc.remoteDescription?.sdp)!==remote)throw Error('Missing identity');
  const media=pc.getTransceivers();
  if(media.length!==(video?2:1))throw Error('Unexpected call tracks');
  const transports=new Set();
  for(const tx of media){
    if(tx.currentDirection!=='sendrecv'||!tx.sender.transport||tx.sender.transport!==tx.receiver.transport)
      throw Error('Unexpected media transport');
    transports.add(tx.sender.transport);
  }
  await Promise.all([...transports].map(t=>verifyTransport(t,remote,pc)));
  return code('pair',sid,[self+'='+mine,id+'='+remote]);
}
window.FrameCallSecurity=Object.freeze({fingerprint,pendingTransport,verifyTransport,verifyMedia,
  roster:(sid,ids)=>code('members',sid,ids)});
})();
