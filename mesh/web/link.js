// This module is bundled in the private FrameMesh closure. Exchange only
// data-only SDP, and only after the two ends have approved their TLS session.
async function localDescription(pc){
 await pc.setLocalDescription();
 if(pc.iceGatheringState!=='complete')await new Promise(resolve=>{
  const timer=setTimeout(finish,2500);
  function finish(){
   clearTimeout(timer);pc.removeEventListener('icegatheringstatechange',check);resolve();
  }
  function check(){if(pc.iceGatheringState==='complete'||pc.signalingState==='closed')finish();}
  pc.addEventListener('icegatheringstatechange',check);check();
 });
 const {type,sdp}=pc.localDescription;
 return {type,sdp};
}
function remoteFingerprint(description){
 const s=description?.sdp;
 if(typeof s!=='string'||s.length>16000||!/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel\s*$/m.test(s)||
    (s.match(/^m=/gm)||[]).length!==1||!/^a=sctp-port:/m.test(s))return '';
 // Do not accept server-reflexive or relayed candidates in this standalone build.
 for(const candidate of s.split(/\r?\n/).filter(x=>x.startsWith('a=candidate:'))){
  if(!/ typ host(?: |$)/.test(candidate))return '';
  const addr=candidate.split(' ')[4];
  if(!/^([0-9a-f:.]+|[a-z0-9-]+\.local\.?)$/i.test(addr))return '';
 }
 return FrameCallSecurity.fingerprint(s);
}
async function inspectChannel(pc,expected){
 if(!expected||remoteFingerprint(pc.remoteDescription)!==expected)throw Error('Remote identity unavailable');
 await FrameCallSecurity.verifyTransport(pc.sctp?.transport,expected,pc);
}
async function protocolInfo(pc){
 try{
  const report=await pc.getStats();
  for(const row of report.values())if(row.type==='transport'&&row.selectedCandidatePairId){
   const pair=report.get(row.selectedCandidatePairId),candidate=report.get(pair?.localCandidateId);
   if(['udp','tcp'].includes(candidate?.protocol))return candidate.protocol.toUpperCase();
  }
 }catch{}
 return '';
}
// Discovery already occurred through a user-approved numeric TLS endpoint.
// WebViews often give ICE random .local names that the other device cannot
// resolve. Pair UDP host ports only with the authenticated socket's address.
// The in-process lab instead uses only addresses owned by this PC.
// These replacements are local to setRemoteDescription, never sent or logged.
function directDescription(desc,addresses){
 const ips=[...new Set(addresses)].filter(ip=>/^[0-9a-fA-F:.]{2,45}$/.test(ip)).slice(0,12);
 const lines=[];
 for(const line of desc.sdp.split(/\r?\n/)){
  if(!/^a=candidate:/i.test(line)){lines.push(line);continue;}
  const fields=line.split(' ');
  if(fields[2]?.toLowerCase()!=='udp'||fields[6]!=='typ'||fields[7]!=='host'||
     !/^\d{1,5}$/.test(fields[5])||Number(fields[5])<1024||Number(fields[5])>65535)continue;
  for(const ip of ips){
   fields[4]=ip;
   lines.push(fields.join(' '));
  }
 }
 return {type:desc.type,sdp:lines.join('\r\n')};
}
function rtcPath({peerIp,host,signal,ready,receive,fallback,invalid}){
 const pc=new RTCPeerConnection({iceServers:[],iceCandidatePoolSize:0});
 const reliable=pc.createDataChannel('mesh-test',{negotiated:true,id:0});
 const probes=pc.createDataChannel('rtt',{negotiated:true,id:1,ordered:false,maxRetransmits:0});
 let closed=false,verified=false,checking=false,remote='',lossTimer;
 function close(){
  if(closed)return;
  closed=true;clearTimeout(lossTimer);
  reliable.close();probes.close();pc.close();
 }
 function lost(){if(!closed)fallback();}
 async function verify(){
  if(closed||checking||!remote||reliable.readyState!=='open'||probes.readyState!=='open')return;
  checking=true;
  try{
   await inspectChannel(pc,remote);
   const protocol=await protocolInfo(pc);
   if(!closed){verified=true;ready(protocol);}
  }catch{if(!closed)invalid();}
 }
 for(const dc of [reliable,probes]){
  dc.onopen=verify;dc.onclose=lost;dc.onerror=lost;
  dc.onmessage=e=>{
   if(closed||!verified||typeof e.data!=='string'||e.data.length>24000)return;
   receive(e.data,dc===probes);
  };
 }
 pc.onconnectionstatechange=()=>{
  clearTimeout(lossTimer);
  if(pc.connectionState==='failed')lost();
  if(pc.connectionState==='disconnected')lossTimer=setTimeout(lost,5000);
 };
 async function describe(){
  try{
   const desc=await localDescription(pc);
   if(!closed){
    if(!remoteFingerprint(desc))return invalid();
    signal(desc);
   }
  }catch{lost();}
 }
 if(host)describe();
 return {close,
  async accept(desc){
   if(closed)return;
   if(remote||desc?.type!==(host?'answer':'offer')||!(remote=remoteFingerprint(desc)))return invalid();
   try{
    await pc.setRemoteDescription(directDescription(desc,[peerIp]));
    if(!host&&!closed)await describe();
    verify();
   }catch{lost();}
  },
  send(text,isProbe){
   const dc=isProbe?probes:reliable;
   if(closed||!verified||dc.readyState!=='open'||dc.bufferedAmount>1024*1024)return false;
   try{dc.send(text);return true;}catch{return false;}
  }};
}
