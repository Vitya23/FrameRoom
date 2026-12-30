// First contact over direct UDP or hybrid WebRTC. Native code owns UDP route
// policy. A scanned ticket is a rendezvous capability, never a profile grant.
(()=>{
 'use strict';
 const utf8=new TextEncoder(),subtle=crypto.subtle;
 const ec={name:'ECDH',namedCurve:'P-256'};
 const random=n=>crypto.getRandomValues(new Uint8Array(n));
 const hex=a=>Array.from(a,v=>v.toString(16).padStart(2,'0')).join('');
 const bytes=s=>Uint8Array.from(s.match(/../g),v=>parseInt(v,16));
 const encode=a=>btoa(String.fromCharCode(...a)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
 const decode=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),v=>v.charCodeAt(0));
 const digest=async s=>new Uint8Array(await subtle.digest('SHA-256',utf8.encode(s)));
 const aes={name:'AES-GCM',length:256};
 const inviteKey=s=>subtle.importKey('raw',bytes(s),aes,false,['encrypt','decrypt']);
 const check=b=>{if(!b)throw Error('Invalid UDP meeting');};
 const word=(a,i=0)=>new DataView(a.buffer,a.byteOffset,a.byteLength).getUint32(i);
 const put=(a,i,n)=>new DataView(a.buffer,a.byteOffset,a.byteLength).setUint32(i,n);
 const stamp=()=>Math.floor(Date.now()/1000);
 const tag=[70,82,85,50]; // FRU2
 const sliceSize=992, maxRecord=24576;
 function parse(code){
  check(typeof code==='string'&&code.length<=460);
  const fields=code.split('|'),[prefix,exp,secret,pub,list]=fields;
  check(fields.length===5&&prefix==='FRU2'&&/^[1-9][0-9]{9}$/.test(exp)&&
    /^[a-f0-9]{64}$/.test(secret)&&/^[A-Za-z0-9_-]{87}$/.test(pub));
  const raw=decode(pub);
  check(raw.length===65&&raw[0]===4&&encode(raw)===pub);
  const endpoints=list?FrameMeshRoutes.invitation(['FRC1',secret,secret,list].join('|')).endpoints:[];
  check(endpoints.every(e=>Number(e.port)>=1024));
  return {code,pub,raw,secret,expires:+exp*1000,endpoints};
 }
 function fresh(t){return t.expires>Date.now()&&t.expires<=(stamp()+150)*1000;}
 async function seal(key,type,seq,body){
  // Random 96-bit IV for the introductory packet (multiple possible senders).
  // All other keys are unique to one direction of one ephemeral exchange.
  const head=new Uint8Array(17);
  head.set(tag);head[4]=type;
  if(type===0||type>=7)head.set(random(12),5);
  else put(head,13,seq);
  const cipher=await subtle.encrypt({name:'AES-GCM',iv:head.subarray(5),additionalData:head},key,body);
  const frame=new Uint8Array(head.length+cipher.byteLength);
  frame.set(head);frame.set(new Uint8Array(cipher),head.length);
  return encode(frame);
 }
 async function unseal(key,frame){
  const head=frame.subarray(0,17);
  return new Uint8Array(await subtle.decrypt({name:'AES-GCM',iv:head.subarray(5),additionalData:head},key,frame.subarray(17)));
 }

 // Saved friends use only a native-validated internet or VPN destination.
 // This is not an invitation: no old QR or ephemeral session keys are stored.
 function destinations(list){
  check(typeof list==='string'&&list.length<=260);
  if(!list)return [];
  const blank='0'.repeat(64);
  const endpoints=FrameMeshRoutes.invitation(['FRC1',blank,blank,list].join('|')).endpoints;
  check(endpoints.every(e=>e.port==='47863'&&e.letter!=='L'));
  return endpoints;
 }
 // Bounded, pairwise discovery. Only an authenticated response covering the
 // current challenge can select a friend. A replayed first packet cannot.
 async function discover(io,pub){
  const {mine,entries,allows}=io.recovery;
  const hello=new Uint8Array(85);
  hello.set(decode(pub));hello.set(random(16),65);put(hello,81,stamp());
  const hash=new Uint8Array(await subtle.digest('SHA-256',hello));
  const targets=[],paths=new Map();
  let active=null;
  for(const entry of entries.slice(0,5)){
   const {secret,id,list,at}=entry;
   if(!allows(entry))continue;
   const key=await subtle.importKey('raw',bytes(secret),'HKDF',false,['deriveKey']);
   const derive=from=>subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:utf8.encode('FrameRoom discovery 1'),
    info:utf8.encode([mine,id].sort().join('/')+'/'+from)},key,aes,false,['encrypt','decrypt']);
   const [tx,rx]=await Promise.all([derive(mine),derive(id)]);
   const target={entry,tx,rx,knock:await seal(tx,7,0,hello),peers:[],replyAt:0};
   targets.push(target);
   if(io.relayOnly||at>Date.now()+60000||Date.now()-at>30*86400000)continue;
   const endpoints=destinations(list),network=io.network();
   // FRM2/3 are routing envelopes only. Never send the saved grant to native.
   const qr={pin:hex(hash),token:hex(random(32)),endpoints};
   const known=new Set();
   for(const ep of FrameMeshRoutes.udpPlan(network,endpoints,true).available){
    if(known.has(ep.ip))continue;
    known.add(ep.ip);
    target.peers.push(FrameMeshRoutes.ticket(qr,ep));
   }
  }
  // One candidate per friend before taking second addresses.
  for(let n=0;n<5&&paths.size<5;n++){
   for(const target of targets){
    if(target.peers[n]&&paths.size<5)paths.set(paths.size,{target,ticket:target.peers[n]});
   }
  }
  function request(route){
   const t=paths.get(route)?.target;
   if(t&&(!active||active===t)&&allows(t.entry))return t.knock;
  }
  async function inspect(frame,kind,entry){
   if(frame.length!==(kind===7?118:150))return null;
   for(const t of active?[active]:targets){
    if(entry&&entry!==t.entry||!allows(t.entry))continue;
    let data;
    try{data=await unseal(t.rx,frame);}catch{continue;}
    if(data[0]!==4||Math.abs(stamp()-word(data,81))>210)return null;
    if(kind!==7&&!hash.every((n,i)=>n===data[i+85]))return null;
    const remote=data.subarray(0,85);
    const other=new Uint8Array(await subtle.digest('SHA-256',remote));
    if(t.other&&t.other!==hex(other))return null;
    let reply;
    if(kind!==9){
     const now=Date.now();
     if(now-t.replyAt<60&&kind===7)return null;
     t.replyAt=now;
     const body=new Uint8Array(117);body.set(hello);body.set(other,85);
     reply=await seal(t.tx,kind+1,0,body);
    }
    if(!allows(t.entry))return null;
    if(kind!==7){active=t;t.other=hex(other);}
    return {entry:t.entry,raw:remote.subarray(0,65),hash:other,reply};
   }
   return null;
  }
  return {request,paths,inspect,hash,targets};
 }

 // WebRTC voice uses 16 kHz µ-law to keep one 32 ms frame comfortably
 // below a datagram MTU. Existing UDP peers retain their 16-bit PCM wire.
 function compress(pcm){
  const samples=new Int16Array(pcm.buffer,pcm.byteOffset,512);
  return Uint8Array.from(samples,s=>{
   const x=Math.min(32635,Math.abs(s))+132;
   const segment=24-Math.clz32(x);
   return ((segment<<4)|((x>>(segment+3))&15))^(s<0?127:255);
  });
 }
 function expand(data){
  const pcm=Int16Array.from(data,b=>{
   const v=b^255;
   const x=(((v&15)*8+132)<<((v>>4)&7))-132;
   return v&128?-x:x;
  });
  return new Uint8Array(pcm.buffer);
 }
 function start(io){
  let search=null;
  const counts={allowed:0,blocked:0,sent:0,replies:0,retried:0,denial:''};
  let stopped=false,local,pair,peer,advertised,knock,helloKey,localHash,keys;
  let started=false,confirmed=false,opening=false,sequence=0,bound=0,pick;
  let reading=Promise.resolve(),pending=0,nextProbe=0,probes=0;
  let nextRecord=1,expected=1,parts=null,queued=0,highestAudio=0,encodingAudio=0;
  let timer,lastWake=0,replyAt=0,expiry=Date.now()+120000;
  const tx=[],routes=new Map(),denied=new Set(),used=new Set();
  function emit(op,extra={}){if(!stopped)io.post(op,extra);}
  // Native handles are positive. Negative handles exist only inside this
  // session, never cross either bridge and compete in the same nomination.
  const rtc=new Map();
  let nextHandle=-2,nativeClosed=false;
  function send(route,data){
   const handle=route===-1?bound:route;
   if(handle<-1)return rtc.get(handle)?.port.send(data);
   if(!nativeClosed&&!io.relayOnly)emit('roomMeetSend',{route,data});
  }
  function discard(handle){
   const r=rtc.get(handle);
   if(!r)return;
   routes.delete(handle);rtc.delete(handle);r.port.close();
  }
  function internet(material,viewer,first,entry){
   if(!io.vdo||stopped||started||rtc.size>=6)return;
   const from=nextHandle--,r={first,entry,info:null};
   rtc.set(from,r);
   const allowed=()=>!stopped&&rtc.has(from)&&io.available()&&(!entry||io.recovery.allows(entry));
   r.port=io.vdo.open({material,viewer,allowed,relay:io.forceTurn,preferTcp:io.preferTcp,cellular:io.cellular,
    delay:io.relayOnly||!entry&&!viewer||entry&&!search.paths.size||counts.denial?0:850,
    progress:step=>{if(!started&&allowed()){counts.webRTC=step;io.progress();}},
    ready:info=>{
     if(started||!allowed())return discard(from);
     r.info=info;
     counts.webRTC='channel';
     if(first)routes.set(from,{attempts:0,next:0});
     io.progress();
    },
    receive:data=>{
     if(!r.info||!allowed())return;
     serialize(()=>receive({from,data,rtc:r}));
    },
    lost:()=>{
     if(stopped||!rtc.has(from))return;
     discard(from);
     if(bound===from||nominated===from)return fail('closed');
     if(!started&&Date.now()<expiry)internet(material,viewer,first,entry);
    }
   });
  }
  function fail(reason){if(!stopped)io.fail(reason);}
  function encrypt(type,body){
   check(keys&&sequence<0xffffffff);
   return seal(keys.tx,type,++sequence,body);
  }
  async function choose(pub,hash){
   const id=hex(hash),mine=hex(localHash);
   check(id!==mine&&encode(pub)!==local.pub);
   if(keys){check(keys.other===id&&keys.pub===encode(pub));return;}
   const other=await subtle.importKey('raw',pub,ec,false,[]);
   const dh=await subtle.deriveBits({name:'ECDH',public:other},pair.privateKey,256);
   const material=await subtle.importKey('raw',dh,'HKDF',false,['deriveKey']);
   const host=mine<id;
   const salt=await digest('FrameRoom meet 2/'+[mine,id].sort().join('/'));
   const direction=n=>subtle.deriveKey({name:'HKDF',salt,hash:'SHA-256',info:utf8.encode('FRU2/'+n)},material,aes,false,['encrypt','decrypt']);
   const [tx,rx]=await Promise.all([direction(+host),direction(+!host)]);
   if(stopped)return;
   if(keys){check(keys.other===id&&keys.pub===encode(pub));return;}
   keys={tx,rx,host,pin:hex(salt),other:id,pub:encode(pub)};
  }
  async function setPeer(ticket){
   check(local&&fresh(local)&&fresh(ticket)&&!advertised&&!started&&!stopped);
   const hash=await digest(ticket.code);
   await choose(ticket.raw,hash);
   if(stopped||started)return;
   const plain=new Uint8Array(97);
   plain.set(local.raw);plain.set(localHash,65);
   knock=await seal(await inviteKey(ticket.secret),0,0,plain);
   if(stopped||started)return;
   advertised=ticket;
   expiry=Math.min(expiry,ticket.expires);
   const remote={pin:hex(hash),token:ticket.secret,endpoints:ticket.endpoints};
   const plan=FrameMeshRoutes.udpPlan(io.network(),io.relayOnly?[]:ticket.endpoints);
   const chosen=[],unique=new Set();
   for(const ep of plan.available){
    const value=ep.ip+'|'+ep.port;
    if(!unique.has(value)){unique.add(value);chosen.push(ep);}
   }
   counts.blocked=plan.blocked.length;
   if(!chosen.length)counts.denial=plan.blocked[0]?.reason||'noaddress';
   internet('invite/'+ticket.code,true,knock);
   io.paired(ticket.endpoints,chosen.length,expiry);
   for(const [route,ep] of chosen.entries())emit('roomMeetPeer',{route,ticket:FrameMeshRoutes.ticket(remote,ep)});
  }
  async function ready(list){
   if(opening||typeof list!=='string')return;
   opening=true;
   pair=await subtle.generateKey(ec,false,['deriveBits']);
   const pub=encode(new Uint8Array(await subtle.exportKey('raw',pair.publicKey)));
   if(io.recovery){
    search=await discover(io,pub);
    if(stopped)return;
    local={pub};localHash=search.hash;
    for(const {entry,knock} of search.targets){
     const mine=io.recovery.mine;
     internet('resume/'+entry.secret+'/'+[mine,entry.id].sort().join('/'),mine>entry.id,knock,entry);
    }
    for(const [route,{ticket}] of search.paths)emit('roomMeetPeer',{route,ticket});
    timer=setInterval(tick,100);
    io.progress();return;
   }
   local=parse(['FRU2',Math.floor(expiry/1000),hex(random(32)),pub,list].join('|'));
   localHash=await digest(local.code);
   helloKey=await inviteKey(local.secret);
   if(stopped)return;
   if(!peer)internet('invite/'+local.code,false,null);
   io.ready(local.code,local.expires,local.endpoints);
   timer=setInterval(tick,100);
   if(peer)await setPeer(peer);
  }
  function use(from){
   if(bound===from)return Promise.resolve(true);
   if(started||pick||stopped)return Promise.resolve(false);
   if(from<-1){if(!rtc.get(from)?.info)return Promise.resolve(false);bound=from;return Promise.resolve(true);}
   return new Promise(resolve=>{
    const wait=setTimeout(()=>{if(pick?.from===from){pick=null;resolve(false);}},1400);
    pick={from,finish(ok){clearTimeout(wait);pick=null;if(ok)bound=from;resolve(ok);}};
    emit('roomMeetUse',{from});
   });
  }
  // The side with the lower invitation digest nominates exactly one
  // bidirectionally verified pair. Competing IPv4 and IPv6 checks can
  // otherwise leave the two devices listening on different sockets.
  const checks=new Map();
  let nominated=0,nomination=null;
  async function probe(){
   const now=Date.now();
   if(stopped||started||!bound||probes>=24)return;
   if(nominated&&bound!==nominated)return;
   const prev=checks.get(bound);
   if(prev&&now<prev.next)return;
   if(!prev&&checks.size>=8)return;
   const tries=(prev?.tries||0)+1;
   const value=nomination||random(16);
   nextProbe=now+Math.min(3600,450*tries);
   checks.set(bound,{value,at:now,next:nextProbe,tries});
   probes++;counts.sent++;
   const target=bound,wire=await encrypt(1,value);
   if(target===bound&&!started)send(-1,wire);
  }
  async function established(e){
   if(started||stopped)return;
   counts.replies++;
   started=true;
   keys.bye=await encrypt(6,new Uint8Array(0));
   if(stopped)return;
   for(const handle of rtc.keys())if(handle!==bound)discard(handle);
   const info=e.rtc?.info;
   // Include both live DTLS endpoints in the signed FrameRoom transcript.
   // A relay of the encrypted handshake onto another PC cannot authenticate.
   const pin=info?hex(await digest('FrameRoom WebRTC 1/'+keys.pin+'/'+info.binding)):keys.pin;
   if(!stopped)io.open({hosting:keys.host,pin,family:e.family,mode:e.mode,rtc:info});
  }
  async function receive(e){
   if(stopped||(!started&&!local)||!Number.isSafeInteger(e.from)||typeof e.data!=='string'||
      e.data.length>1600||(started&&bound!==e.from))return;
   if(e.rtc){if(rtc.get(e.from)!==e.rtc||!e.rtc.info)return;}
   else if(io.relayOnly||nativeClosed||e.from<1||e.from>2147483647||
      !['L','M','V'].includes(e.mode)||!['IPv4','IPv6'].includes(e.family))return;
   if(!started&&Date.now()>=expiry)return;
   const frame=decode(e.data),kind=frame[4];
   if(frame.length<33||frame.length>1200||!tag.every((v,i)=>frame[i]===v)||kind>9)return;
   if(kind>=7){
    if(!search||started||nominated&&nominated!==e.from)return;
    const r=await search.inspect(frame,kind,e.rtc?.entry);
    if(!r||stopped||!await use(e.from)||stopped)return;
    if(r.reply)send(-1,r.reply);
    if(kind!==7){
     await choose(r.raw,r.hash);
     if(stopped||!io.recovery.allows(r.entry))return;
     io.recovery.select(r.entry);
     await probe();
    }
    return;
   }
   if(kind===0&&io.recovery)return;
   if(kind===0){
    if(started||frame.length!==130||!fresh(local))return;
    const plain=await unseal(helloKey,frame);
    await choose(plain.subarray(0,65),plain.subarray(65));
    if(stopped||started||nominated&&nominated!==e.from)return;
    if(!await use(e.from))return;
    await probe();
    return;
   }
   if(!keys||frame.subarray(5,13).some(v=>v!==0)||!word(frame,13))return;
   const seq=word(frame,13);
   if(kind===5&&(!confirmed||seq<=highestAudio))return;
   if(!started&&kind>2)return;
   const body=await unseal(keys.rx,frame);
   if(stopped)return;
   if(kind===1||kind===2){
    if((body.length!==16&&body.length!==17)||used.has(seq)||used.size>=128)return;
    const now=Date.now(),selected=body.length===17;
    if(selected&&(body[16]!==1||keys.host!==(kind===2)))return;
    if(nominated&&nominated!==e.from)return;
    if(kind===2){
     const sent=checks.get(e.from);
     if(started||!sent||now-sent.at>6500||hex(body)!==hex(sent.value))return;
     used.add(seq);
     if(!keys.host)return;
     if(!await use(e.from)||stopped)return;
     if(selected){
      if(nominated===e.from)await established(e);
     }else if(!nominated){
      nominated=e.from;
      nomination=new Uint8Array(17);nomination.set(random(16));nomination[16]=1;
      checks.delete(e.from);probes=0;
      await probe();
     }
     return;
    }
    if(!selected&&now-replyAt<100)return;
    used.add(seq);
    if(!await use(e.from)||stopped)return;
    replyAt=now;
    send(-1,await encrypt(2,body));
    if(selected){
     nominated=e.from;
     await established(e);
    }else await probe();
    return;
   }
   if(kind===6&&body.length===0){fail('bye');return;}
   if(kind===5){
    if(body.length!==(bound<-1?528:1040)||!confirmed||seq<=highestAudio)return;
    highestAudio=seq;
    const samples=bound<-1?expand(body.subarray(16)):body.subarray(16);
    io.audio(hex(body.subarray(0,16)),btoa(String.fromCharCode(...samples)));
    return;
   }
   if(kind===4){
    const record=tx[0];
    if(body.length!==5||!record||record.id!==word(body)||body[4]>=record.n)return;
    const piece=record.pieces[body[4]];
    if(!piece?.sent)return;
    piece.ack=true;
    if(record.pieces.every(p=>p.ack)){queued-=record.bytes;tx.shift();}
    flush();return;
   }
   if(kind!==3||body.length<7||body.length>sliceSize+6)return;
   const id=word(body),index=body[4],n=body[5];
   if(id>expected||id+1<expected||!id||!n||n>Math.ceil(maxRecord/sliceSize)||index>=n||
       (index<n-1&&body.length!==sliceSize+6)||index*sliceSize+body.length-6>maxRecord)return;
   if(id===expected){
    if(!parts)parts=Array(n).fill(null);
    if(parts.length!==n)return;
    if(!parts[index])parts[index]=body.slice(6);
   }
   send(-1,await encrypt(4,body.subarray(0,5)));
   if(id!==expected||!parts.every(Boolean))return;
   const raw=new Uint8Array((n-1)*sliceSize+parts[n-1].length);
   for(let i=0;i<n;i++)raw.set(parts[i],i*sliceSize);
   parts=null;expected++;
   io.data(encode(raw));
  }
  // Small selective-repeat window for ordered application records. A packet
  // retry is the same ciphertext. Voice is never held behind this queue.
  let nextSend=0;
  function flush(){
   const item=tx[0],now=Date.now();
   if(stopped||!item||!item.ready||now<nextSend)return;
   if(!item.start)item.start=now;
   if(now-item.start>12500){fail('timeout');return;}
   let outstanding=0;
   for(const p of item.pieces){
    if(p.ack)continue;
    if(++outstanding>4)break;
    if(now<p.next)continue;
    if(p.sent)counts.retried++;
    p.sent++;
    p.next=now+Math.min(2400,320*(2**(p.sent-1)));
    send(-1,p.wire);
   }
   nextSend=now+(confirmed?55:250);
  }
  function write(raw){
   if(!started||stopped||!raw.length||raw.length>maxRecord)return false;
   if(tx.length>=96||queued+raw.length>393216||nextRecord>0xffffffff){
    queueMicrotask(()=>fail('busy'));return false;
   }
   const n=Math.ceil(raw.length/sliceSize);
   const item={id:nextRecord++,n,pieces:[],bytes:raw.length,ready:false};
   tx.push(item);queued+=raw.length;
   for(let i=0;i<n;i++){
    const data=raw.subarray(i*sliceSize,(i+1)*sliceSize),chunk=new Uint8Array(6+data.length);
    put(chunk,0,item.id);chunk[4]=i;chunk[5]=n;chunk.set(data,6);
    item.pieces.push({sent:0,next:0,ack:false,wire:encrypt(3,chunk)});
   }
   Promise.all(item.pieces.map(async p=>{p.wire=await p.wire;})).then(()=>{
    item.ready=true;flush();
   }).catch(()=>fail('identity'));
   return true;
  }
  function tick(){
   if(stopped)return;
   if(started){flush();return;}
   const now=Date.now();
   if(now>=expiry){fail('expired');return;}
   if(keys&&bound&&now>=nextProbe&&probes<24)serialize(probe,()=>fail('identity'));
   if(nominated||(!knock&&!search))return;
   let sent=false;
   for(const [route,retry] of routes){
    if(retry.attempts>=15||now<retry.next)continue;
    const first=route<-1?rtc.get(route)?.first:search?search.request(route):knock;
    if(first){send(route,first);counts.sent++;sent=true;}
    retry.next=now+Math.min(7000,550*(2**retry.attempts++));
   }
   if(sent)io.progress();
  }
  function serialize(fn,invalid){
   if(stopped||pending>=48)return;
   pending++;
   reading=reading.then(()=>{if(!stopped)return fn();}).catch(()=>{
    if(!stopped&&invalid)invalid();
   }).finally(()=>{pending--;});
  }
  return {
   counts,
   wake(){
    if(search&&!started&&!stopped&&Date.now()-lastWake>2500){
     lastWake=Date.now();
     for(const retry of routes.values()){retry.attempts=0;retry.next=0;}
    }
   },
   start(ticket,opts){
    peer=ticket;
    if(io.relayOnly&&io.desktop){
     nativeClosed=true;
     serialize(()=>ready(''),()=>fail('invalid'));
    }else emit('roomMeetStart',io.relayOnly?{...opts,relayOnly:true,allowLan:false}:opts);
   },
   accept(ticket){
    if(!local||advertised||started||stopped)return;
    serialize(()=>setPeer(ticket),()=>io.invalid());
   },
   event(e){
    if(stopped)return;
    if(nativeClosed)return;
    if(e.type==='meetReady')serialize(()=>ready(io.relayOnly?'':e.list),()=>fail('invalid'));
    if(e.type==='meetClosed'){
     if(io.vdo&&io.desktop&&!started&&e.reason==='bind'&&!bound){
      nativeClosed=true;serialize(()=>ready(''),()=>fail('invalid'));return;
     }
     fail(e.reason||'closed');
    }
    if(e.type==='meetUse'&&e.from===pick?.from&&pick)pick.finish(e.ok===true);
    if(!io.relayOnly&&e.type==='meetRoute'&&Number.isInteger(e.route)&&e.route>=0&&e.route<5&&!started){
     // Windows can lift a temporary denial after the other routes ran out of tries.
     if(e.ok){
      if(denied.delete(e.route))counts.blocked--;
      if(!routes.has(e.route))routes.set(e.route,{attempts:0,next:0});
      if(!counts.blocked)counts.denial='';
     }else{
      routes.delete(e.route);
      if(!denied.has(e.route)){denied.add(e.route);counts.blocked++;}
      counts.denial=e.reason;
     }
     counts.allowed=[...routes.keys()].filter(n=>n>=0).length;
     io.progress();
    }
    if(e.type==='meetData'&&!e.rtc)serialize(()=>receive(e));
   },
   write,
   // One optional record at most, only in a vacant native UDP window.
   // Never feed the queue limit (which would reset an otherwise good call).
   portraitReady:()=>confirmed&&started&&!stopped&&!nativeClosed&&!io.relayOnly&&bound>0,
   writePortrait(raw){
    if(!confirmed||!started||stopped||nativeClosed||io.relayOnly||bound<=0||
       tx.length||queued||raw.length>4*sliceSize||nextRecord>=0xffffffff)return false;
    return write(raw);
   },
   audio(id,pcm){
    if(stopped||!confirmed||encodingAudio>=4||pcm.length!==1368)return;
    const samples=decode(pcm);
    if(samples.length!==1024)return;
    const data=new Uint8Array(bound<-1?528:1040);
    data.set(bytes(id));data.set(bound<-1?compress(samples):samples,16);encodingAudio++;
    encrypt(5,data).then(wire=>{
     if(stopped||!io.speaking(id))return;
     if(bound<-1){if(!rtc.get(bound)?.port.audio(wire))return;}
     else send(-1,wire);
     io.sent();
    }).catch(()=>fail('identity')).finally(()=>{encodingAudio--;});
   },
   confirm(){
    if(stopped||!started||confirmed)return;
    confirmed=true;
    if(bound<-1&&io.desktop){
     if(!nativeClosed)emit('roomMeetStop');
     nativeClosed=true;
    }else emit('roomMeetConfirm',bound<-1?{webRTC:true}:{});
    if(bound<-1)rtc.get(bound).first=null;
    pair=helloKey=local=advertised=peer=knock=search=null;
    routes.clear();
   },
   stop(notify){
    if(stopped)return;
    if(notify&&started&&keys?.bye)send(-1,keys.bye);
    stopped=true;clearInterval(timer);pick?.finish(false);
    tx.length=0;
    for(const from of rtc.keys())discard(from);
    if(!nativeClosed)io.post('roomMeetStop',{});
   }
  };
 }
 window.FrameMeet=Object.freeze({start,parse,fresh,destinations});
})();
