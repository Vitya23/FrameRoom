// A separate data-only endpoint. Signalling carries the random routing address,
// never an invitation, device credential, profile or message. Use the ordered
// DTLS channel directly, without the SDK's signalling fallback.
(()=>{
'use strict';
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const nonce=()=>hex(random(16));
const encode=b=>btoa(String.fromCharCode(...b)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function decode(s){
 if(typeof s!=='string'||!/^[\w-]{43}$/.test(s))throw Error('Invalid key');
 const b=Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')+'='),x=>x.charCodeAt(0));
 if(encode(b)!==s)throw Error('Invalid encoding');
 return b;
}
const valid=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
const key=b=>crypto.subtle.importKey('raw',b,{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
function invite(address){
 if(!valid(address))throw Error('Invalid address');
 const b=random(32);
 b.set(address.match(/../g).map(v=>parseInt(v,16)));
 return 'FR1-'+encode(b);
}
function parse(token){
 if(typeof token!=='string'||!token.startsWith('FR1-'))throw Error('Invalid version');
 const b=decode(token.slice(4));
 return {address:hex(b.slice(0,16)),secret:b.slice(16)};
}
function proof(k,connection,hostNonce,phoneNonce,id,name){
 const bytes=label=>new TextEncoder().encode(JSON.stringify(['FrameRoom Device v1',label,connection.binding,hostNonce,phoneNonce,id,name]));
 const sign=async label=>new Uint8Array(await crypto.subtle.sign('HMAC',k,bytes(label)));
 return {
  sign:async label=>encode(await sign(label)),
  verify:(label,sig)=>crypto.subtle.verify('HMAC',k,decode(sig),bytes(label)),
  digits:async ()=>String(new DataView((await sign('compare')).buffer).getUint32(0)%1000000).padStart(6,'0')
 };
}
function service({address,host=false,relay=false,connected,failed}){
 if(!valid(address))throw Error('Invalid address');
 const streamID='frd'+address,links=new Set(),sdk=new VDONinjaSDK({forceTURN:relay,host:'wss://wss.vdo.ninja',salt:'vdo.ninja',debug:false});
 let stopped=false;
 const disconnect=()=>sdk.disconnect().catch(()=>{});
 function stop(){
  if(stopped)return;
  stopped=true;clearTimeout(timeout);
  for(const link of links)link.close();
  disconnect();
 }
 function lost(){
  if(stopped)return;
  stop();failed();
 }
 function attach({uuid,type,streamID:remoteID}){
  const c=sdk.connections.get(uuid)?.[type],dc=c?.dataChannel,pc=c?.pc;
  if(!dc||!pc||dc.readyState!=='open'||[...links].some(l=>l.channel===dc))return;
  const local=FrameCallSecurity.fingerprint(pc.localDescription?.sdp),remote=FrameCallSecurity.fingerprint(pc.remoteDescription?.sdp);
  if(stopped||!local||!remote||dc.ordered===false||links.size>=(host?10:1)||
     (host?type!=='publisher':(type!=='viewer'||remoteID!==streamID))||
     (relay&&pc.getConfiguration().iceTransportPolicy!=='relay')){
   dc.close();pc.close();return;
  }
  let closed=false,waiting=0,last=Date.now(),deadline=last+18000;
  function close(){
   if(closed)return;
   closed=true;clearInterval(ticker);links.delete(link);
   dc.removeEventListener('message',receive);
   try{dc.close();pc.close();}catch{}
   link.end?.();
   if(!host&&!stopped)lost();
  }
  function send(packet){
   if(closed||dc.readyState!=='open')return false;
   try{
    const raw=JSON.stringify({pipe:{frDevice1:packet}});
    if(raw.length>16000||dc.bufferedAmount>524288)throw Error('Channel full');
    dc.send(raw);return true;
   }catch{close();return false;}
  }
  const link={binding:[address,...(host?[local,remote]:[remote,local])],send,close,channel:dc,
   get closed(){return closed;},until:at=>{deadline=at;}};
  links.add(link);
  const ticker=setInterval(()=>{
   if((deadline&&Date.now()>=deadline)||Date.now()-last>55000)return close();
   send({t:'beat'});
  },15000);
  let queue=FrameCallSecurity.verifyTransport(pc.sctp?.transport,remote,pc).then(()=>{
   if(closed)return;
   clearTimeout(timeout);connected(link);
  }).catch(close);
  function receive(event){
   if(closed||typeof event.data!=='string'||event.data.length>16000)return;
   let p;
   try{p=JSON.parse(event.data)?.pipe?.frDevice1;}catch{return;}
   if(!p||typeof p.t!=='string')return;
   last=Date.now();
   if(p.t==='beat')return;
   if(++waiting>(host?64:400))return close();
   queue=queue.then(()=>{waiting--;if(!closed)return link.receive(p);}).catch(close);
  }
  dc.addEventListener('message',receive);
  dc.addEventListener('close',close,{once:true});
  dc.addEventListener('error',close,{once:true});
 }
 const timeout=setTimeout(lost,35000);
 sdk.addEventListener('dataChannelOpen',e=>{if(!stopped)attach(e.detail);});
 sdk.addEventListener('reconnectFailed',lost);
 if(!host)sdk.addEventListener('connectionFailed',lost);
 (async()=>{
  await sdk.connect();
  if(stopped)return disconnect();
  if(host){await sdk.publish(new MediaStream(),{streamID});clearTimeout(timeout);}
  else await sdk.view(streamID,{audio:false,video:false,downloads:false});
  if(stopped)disconnect();
 })().catch(lost);
 return {stop};
}
window.FrameDeviceLink=Object.freeze({key,proof,service,parse,invite,nonce,valid,decode,encode,random});
})();
