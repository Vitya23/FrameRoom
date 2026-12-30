'use strict';
// WebCrypto and certificate-report contracts with synthetic, non-secret
// byte arrays. Live browser tests additionally check the negotiated SRTP.
const assert=require('node:assert/strict');
const {webcrypto,createHash}=require('node:crypto');
const source=require('node:fs').readFileSync(require.resolve('../app/stream/call-security.js'),'utf8');
const window={},timers=new Set();
require('node:vm').runInNewContext(source,{window,TextEncoder,crypto:webcrypto,
  setTimeout:fn=>{timers.add(fn);return fn;},clearTimeout:fn=>timers.delete(fn)});
const {verifyTransport,verifyMedia,fingerprint,roster}=window.FrameCallSecurity;
const cert=n=>Uint8Array.of(n,32,n,22).buffer;
const digest=n=>createHash('sha256').update(new Uint8Array(cert(n))).digest('hex');
const print=n=>digest(n).match(/../g).join(':').toUpperCase();
const line=n=>'a=fingerprint:sha-256 '+print(n)+'\r\n';
const media='m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n';
const sdp=n=>media+line(n);
const dtls=n=>({state:'connected',getRemoteCertificates:()=>[cert(n)]});
function link(a,b){
  const transport=dtls(b);
  return {localDescription:{sdp:sdp(a)},remoteDescription:{sdp:sdp(b)},
    getTransceivers:()=>[{currentDirection:'sendrecv',sender:{transport},receiver:{transport}}]};
}
async function run(){
  assert.equal(fingerprint(sdp(1)),digest(1));
  assert.equal(fingerprint(line(1)+media),digest(1));
  for(const bad of [media,line(1),sdp(1)+media,sdp(1)+sdp(2),line(1)+sdp(2)])assert.equal(fingerprint(bad),'');
  await verifyTransport(dtls(1),digest(1));
  const wait=window.FrameCallSecurity.pendingTransport,pc=new EventTarget();
  const pending=()=>Object.assign(new EventTarget(),dtls(1),{state:'connecting'});
  const a1=pending(),a2=pending(),active=()=>true;
  assert.equal(wait(pc,[dtls(1)],active),undefined);
  const both=wait(pc,[a1,a1,a2],active);
  a1.state='connected';a1.dispatchEvent(new Event('statechange'));
  assert.equal(timers.size,1,'other transport must still be pending');
  a2.state='connected';a2.dispatchEvent(new Event('statechange'));await both;
  assert.equal(timers.size,0);await verifyTransport(a2,digest(1));
  await assert.rejects(verifyTransport(a2,digest(2)));
  const stale=pending(),timeout=wait(pc,[stale],active);
  [...timers][0]();await timeout;assert.equal(timers.size,0);
  await assert.rejects(verifyTransport(stale,digest(1)));
  const gone=pending(),closing=wait(pc,[gone],active);
  gone.state='closed';gone.dispatchEvent(new Event('statechange'));await closing;
  assert.equal(timers.size,0);await assert.rejects(verifyTransport(gone,digest(1)));
  console.log('PASS bounded DTLS readiness, all transports required, timeout and close grant no access');
  // The browser can retain a stale transport property. No individual
  // field, including a matching fingerprint, suffices for this case.
  function live(){
    const session=link(1,2),t=session.getTransceivers()[0].sender.transport;
    t.state='connecting';t.iceTransport={state:'connected'};
    const transport={type:'transport',id:'media',dtlsState:'connected',dtlsCipher:'test',srtpCipher:'test',
      remoteCertificateId:'other',localCertificateId:'mine',selectedCandidatePairId:'selected'};
    const pair={type:'candidate-pair',state:'succeeded',nominated:true,transportId:'media'};
    const entry=n=>({type:'certificate',fingerprintAlgorithm:'sha-256',fingerprint:print(n)});
    const rows=new Map([['media',transport],['selected',pair],['mine',entry(1)],['other',entry(2)]]);
    session.connectionState='connected';session.getStats=async()=>rows;
    return {session,t,pair,rows,transport,verify:()=>verifyTransport(t,digest(2),session)};
  }
  await live().verify();
  for(const change of [
   o=>o.session.connectionState='connecting',o=>o.t.iceTransport.state='disconnected',
   o=>o.t.state='failed',o=>o.t.getRemoteCertificates=()=>[cert(4)],o=>o.t.getRemoteCertificates=()=>[],
   o=>o.transport.dtlsState='connecting',o=>delete o.transport.srtpCipher,o=>delete o.transport.dtlsCipher,
   o=>o.pair.transportId='unrelated',o=>o.pair.nominated=false,o=>o.pair.state='failed',
   o=>o.rows.delete('other'),o=>o.rows.get('mine').fingerprint=print(3),o=>o.rows.get('other').fingerprint=print(3),
   o=>o.rows.set('duplicate',{...o.transport}),o=>o.session.remoteDescription.sdp=sdp(3),
   o=>o.session.getTransceivers=()=>link(1,2).getTransceivers()
  ]){
   const sample=live();change(sample);await assert.rejects(sample.verify());
  }
  const control=live();control.session.getTransceivers=()=>[];
  control.session.sctp={state:'connected',transport:control.t};await control.verify();
  control.session.sctp.state='connecting';await assert.rejects(control.verify());
  console.log('PASS stale property needs live transport, both bound certificates and the selected path');
  const report=new Map([
    ['media',{type:'transport',dtlsState:'connected',remoteCertificateId:'remote'}],
    ['remote',{type:'certificate',fingerprint:print(2),fingerprintAlgorithm:'sha-256'}]
  ]);
  const stats={getStats:async()=>report};
  await verifyTransport({state:'connected'},digest(2),stats);
  await assert.rejects(verifyTransport({state:'connecting'},digest(2),stats));
  await assert.rejects(verifyTransport(dtls(1),digest(2),stats));
  report.delete('remote');
  await assert.rejects(verifyTransport({state:'connected'},digest(2),stats));
  const a='a'.repeat(32),b='b'.repeat(32),session='1'.repeat(32),next='2'.repeat(32);
  const ab=await verifyMedia(link(1,2),a,b,session,digest(2),false);
  const ba=await verifyMedia(link(2,1),b,a,session,digest(1),false);
  assert(ab===ba);
  assert(ab!==await verifyMedia(link(1,2),a,b,next,digest(2),false));
  assert(ab!==await verifyMedia(link(1,3),a,b,session,digest(3),false));
  await assert.rejects(verifyMedia(link(1,2),a,b,session,digest(3),false));
  await assert.rejects(verifyMedia(link(1,2),a,b,session,digest(2),true));
  const group=await roster(session,[a,b]);
  assert(group===await roster(session,[b,a]));
  assert(group!==ab&&group!==await roster(next,[a,b]));
  console.log('Call security OK: certificate, reports, missing evidence, endpoint and session binding');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
