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

// Match the remote leaf certificate to the authenticated SDP. Older
// engines may expose it through the standard certificate report only.
async function verifyTransport(transport,expected,pc){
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
window.FrameCallSecurity=Object.freeze({fingerprint,verifyTransport,verifyMedia,
  roster:(sid,ids)=>code('members',sid,ids)});
})();
