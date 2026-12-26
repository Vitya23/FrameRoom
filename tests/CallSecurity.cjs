'use strict';
// WebCrypto and certificate-report contracts with synthetic, non-secret
// byte arrays. Live browser tests additionally check the negotiated SRTP.
const assert=require('node:assert/strict');
const {webcrypto,createHash}=require('node:crypto');
const source=require('node:fs').readFileSync(require.resolve('../app/stream/call-security.js'),'utf8');
const window={};
require('node:vm').runInNewContext(source,{window,TextEncoder,crypto:webcrypto});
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
