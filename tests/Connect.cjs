'use strict';
// Two real application shells, two independent profiles and the actual signed
// Mesh protocol. Only native events, frame delivery and audio devices are fake.
// The isolated JVM/C# loopback tests cover pinned TLS separately.
const assert=require('node:assert/strict');
const {randomBytes,createHash}=require('node:crypto');
const path=require('node:path');
const jsQR=require('../app/mobile/vendor/jsQR.js');
const {openClients}=require('./ClientHarness.cjs');
const token=()=>randomBytes(32).toString('hex');
const digest=key=>createHash('sha256').update(Buffer.from(key,'base64')).digest('hex').slice(0,32);
const wifi={network:'wifi',mobileState:'other'};
const cellular={network:'mobile',mobileState:'ready',mobileV6:true,mobileV4:false};
const vpn={network:'vpn',mobileState:'vpn',vpnV4:true,vpnV6:true};
const offline={network:'offline',mobileState:'offline'};
const lan={ip:'192.168.23.10',label:'Ethernet',network:'ethernet',kind:'lan',lan:true,vpn:true,preferred:true,family:'ipv4'};
const wan={ip:'2001:db8::12',label:'Ethernet',network:'ethernet',kind:'public',mobile:true,vpn:true,family:'ipv6'};
const tunnel={ip:'10.24.1.9',network:'other',kind:'lan',tunnel:true,lan:false,vpn:true,family:'ipv4'};
const q=(p,id)=>p.locator('#frame-connect '+id).first();
const click=(p,id)=>q(p,id).click();
const see=(p,id)=>q(p,id).waitFor();
const shot=async(p,name)=>{
 if(process.env.FR_CONN_OUT)await p.screenshot({path:path.join(process.env.FR_CONN_OUT,name+'.png'),
  animations:'disabled',mask:[p.locator('#localCode:visible,#codeText:visible,.my-code:visible,#frame-connect #detailsNote:visible')]});
};
// A second ordered TLS stream and a packet queue in memory. The application
// on each side creates and verifies its own proofs and encrypts the UDP data.
// Only the source port changes in transit, as it would with a NAT mapping.
function mockPaths(push,sids){
 const ids=['',''],local=[46010,46011],mapped=[51010,51011],observed=[0,0];
 const reverse={port:47011,pin:token(),token:token()};
 const sent=[0,0],controls=[[],[]],confirmed=[false,false],udpVoice=[0,0],backVoice=[0,0];
 const afterSwitch='Сообщение по обратному пути';
 let callId='',tag='',receipt=false,silence=false;
 const event=(i,type,fields={})=>push(i,{type,sid:sids[i],path:ids[i],...fields});
 function native(i,m){
  const other=1-i;
  assert(m.sid===sids[i]);
  if(m.op==='roomPathStart'){
   assert(!ids[i]&&/^[a-f0-9]{32}$/.test(m.path)&&m.path!==ids[other]&&!sids.includes(m.path));
   assert.equal(m.allowLan,false);
   ids[i]=m.path;
   if(ids.every(Boolean)){
    event(0,'pathUdp',{port:local[0]});
    event(1,'pathUdp',{port:local[1]});
    event(1,'pathOffer',reverse);
   }
   return;
  }
  assert(ids[i]&&m.path===ids[i]);
  if(m.op==='roomPathPeer'){
   if(m.kind==='udp'){
    assert.equal(m.port,local[other]);
   }else{
    assert.equal(m.kind,'reverse');assert.equal(i,0);
    assert(m.port===reverse.port&&m.pin===reverse.pin&&m.token===reverse.token);
    event(0,'pathOpen');event(1,'pathOpen');
   }
   return;
  }
  if(m.op==='roomPathDrop'){
   assert.equal(m.kind,'udp');return;
  }
  if(m.op==='roomPathStop')return;
  if(m.op==='roomPathPort'){
   assert.equal(m.port,mapped[other]);
   observed[i]=m.port;
   return;
  }
  if(m.op==='roomPathUdp'){
   const wire=Buffer.from(m.data,'base64url'),kind=wire[5],sequence=wire.readUInt32BE(8);
   assert.equal(wire.toString('ascii',0,4),'FRU1');
   assert.equal(wire[4],1-i);
   assert(sequence>sent[i]&&[1,2,3].includes(kind));
   sent[i]=sequence;
   assert.equal(wire.length,kind===3?1068:44);
   if(kind===3){
    // Encrypted call id and PCM, followed by the authentication tag.
    assert(callId&&wire.subarray(12,28).toString('hex')!==callId);
    assert.equal(observed[i],mapped[other]);
    udpVoice[i]++;
    if(silence&&i===0)return; // small probes and reverse-direction audio still pass
   }
   return event(other,'pathData',{port:mapped[i],data:m.data});
  }
  if(m.op==='roomPathConfirm'){
   assert(!confirmed[i]);
   confirmed[i]=true;
   return;
  }
  if(m.op==='roomPathSend'){
   const msg=JSON.parse(Buffer.from(m.data,'base64url'));
   if(msg.t==='back'){
    if(msg.op==='proof')assert(typeof msg.mac==='string'&&msg.mac.length===43);
    if(['armed','switch'].includes(msg.op))assert(confirmed[i]);
    if(msg.op!=='keep')controls[i].push(msg.op);
   }else{
    assert(controls[i].includes('switch'),'standby must not carry user data');
    if(msg.t==='audio')backVoice[i]++;
    const chat=msg.t==='friend'&&msg.packet?.op==='chat'&&msg.packet.body;
    if(i===0&&chat?.op==='begin'&&chat.body?.text===afterSwitch)tag=chat.tag;
    if(i===1&&chat?.op==='ack'&&tag&&chat.tag===tag)receipt=true;
   }
   return event(other,'pathPacket',{data:m.data});
  }
  assert.fail('Unexpected path operation '+m.op);
 }
 return {native,event,controls,udpVoice,backVoice,afterSwitch,silence:()=>{silence=true;},
  call:id=>{callId=id;},delivered:()=>receipt,
  ready:()=>confirmed.every(Boolean)&&observed.every(Boolean)&&controls.every(v=>v.includes('armed'))};
}
// No native TCP operation is available in this fixture. The real WebViews'
// scripts negotiate, authenticate and encrypt every application record.
// Only a native endpoint handle and the original opaque datagram cross here.
function mockMeeting(push,sids,captures,replyMode){
 const endpoints=[lan.ip,'192.168.23.11'],ports=[51001,51002],from=77;
 const routes=[new Set(),new Set()],bound=[false,false];
 const confirmed=[false,false],stopped=[false,false],counts=[Array(7).fill(0),Array(7).fill(0)];
 const event=(i,type,body)=>push(i,{type,sid:sids[i],...body});
 let lose=false,dropped='',retried=false,copy='';
 function native(i,m){
  const peer=1-i;
  if(m.op==='roomMeetStart'){
   assert(!sids[i]&&/^[a-f0-9]{8,32}$/.test(m.sid)&&m.sid!==sids[peer]);
   assert(!m.allowLan);
   if(i===0)assert.deepEqual(m.ips,[lan.ip]);
   sids[i]=m.sid;
   return event(i,'meetReady',{list:replyMode&&i===0?'':['LV',endpoints[i],ports[i]].join(',')});
  }
  assert(sids[i]&&m.sid===sids[i]&&!stopped[i]);
  if(m.op==='roomMeetCopy'){
   assert(replyMode&&i===1&&m.ticket.startsWith('FRU2|')&&m.ticket.endsWith('LV,'+endpoints[i]+','+ports[i]));
   copy=m.ticket;
   return event(i,'copied',{ok:true});
  }
  if(m.op==='roomMeetPeer'){
   assert.equal(i,replyMode?0:1);
   assert(Number.isInteger(m.route)&&m.route>=0&&m.route<5);
   assert(typeof m.ticket==='string'&&m.ticket.startsWith(['FRM1',endpoints[peer],ports[peer],''].join('|')));
   routes[i].add(m.route);
   return event(i,'meetRoute',{route:m.route,ok:true});
  }
  if(m.op==='roomMeetUse'){
   assert.equal(m.from,from);
   bound[i]=true;
   return event(i,'meetUse',{from,ok:true});
  }
  if(m.op==='roomMeetConfirm'){
   assert(bound[i]&&!confirmed[i]);
   confirmed[i]=true;
   return;
  }
  if(m.op==='roomMeetStop'){stopped[i]=true;return;}
  assert.equal(m.op,'roomMeetSend');
  assert(sids[peer]&&(m.route===-1?bound[i]:routes[i].has(m.route)));
  const wire=Buffer.from(m.data,'base64url'),type=wire[4];
  assert(wire.length>=33&&wire.length<=1200&&wire.toString('ascii',0,4)==='FRU2'&&type<=6);
  counts[i][type]++;
  if(type===5){
   assert(confirmed[i]&&wire.length===1073);
   captures[i]++;
  }
  // Lose a single encrypted record after pairing. The reliable queue must
  // resend that record while preserving exactly-once chat delivery.
  if(lose&&i===0&&type===3){
   if(!dropped){dropped=m.data;return;}
   if(dropped===m.data)retried=true;
  }
  if(!stopped[peer])return event(peer,'meetData',{from,mode:'L',family:'IPv4',data:m.data});
 }
 return {native,confirmed,stopped,counts,copied:()=>copy,loseNext:()=>{lose=true;},retried:()=>retried};
}
// Only the first pairing has a QR and a simulated TLS connection. After
// restart the native stand-ins know just TEST-NET destinations and opaque
// UDP frames. The real clients load the saved grants and authenticate again.
function mockResume(push,sids,captures){
 const ips=['203.0.113.31','198.51.100.14'],port=47863;
 const lists=ips.map(ip=>'MV,'+ip+','+port);
 const sessions=[null,null],issued=new Set(),routes=new Set(),confirmed=[0,0],approved=[false,false];
 let grant='',restarted=false,down=false,hold=false,scans=0;
 const history=[new Set(),new Set()];
 const event=(i,type,body={})=>push(i,{type,sid:sessions[i].sid,...body});
 const snapshot=i=>({meetVersion:1,resumeVersion:1,resumeList:down?'':lists[i],
  ...(down?offline:restarted&&i?{network:'mobile',mobileState:'ready',mobileV4:true,mobileV6:false}:{})});
 function initial(i,msg){
  if(msg.t==='hello')assert.equal(msg.resumeVersion,1);
  if(msg.t!=='approve')return;
  assert(!approved[i]&&msg.addresses===lists[i]);
  if(i===0){
   assert(/^[0-9a-f]{64}$/.test(msg.grant));
   grant=msg.grant;
  }else assert(!msg.grant);
  approved[i]=true;
 }
 function native(i,m){
  const j=1-i;
  if(m.op==='roomScan'){assert(!restarted&&++scans===1);return;}
  if(!m.op.startsWith('roomMeet')){
   if(restarted)assert(!['roomListen','roomJoin','roomCopy','roomRotate','roomSend','roomApk','roomApkStart'].includes(m.op),
    'unexpected TLS or manual pairing after restart');
   return;
  }
  assert(restarted&&approved.every(Boolean)&&grant,'no background sessions before the verified restart');
  assert(!JSON.stringify(m).includes(grant),'stored grant leaked to native');
  if(m.op==='roomMeetStart'){
   assert(!sessions[i]||sessions[i].stopped,'one active UDP session per device');
   assert(m.resume===true&&!m.allowLan&&/^[a-f0-9]{24}$/.test(m.sid));
   if(!i)assert(Array.isArray(m.ips)&&m.ips.length===1&&m.ips[0]===ips[i],'wrong local resume endpoint');
   assert(!issued.has(m.sid)&&!sids.includes(m.sid),'every session requires a fresh ID');
   issued.add(m.sid);
   sessions[i]={sid:m.sid,from:701+issued.size,stopped:false,bound:false,registered:false,confirmed:false};
   return event(i,'meetReady',{list:lists[i]});
  }
  const own=sessions[i],peer=sessions[j];
  assert(own&&!own.stopped&&m.sid===own.sid,'event for wrong UDP session');
  if(m.op==='roomMeetStop'){own.stopped=true;return;}
  if(m.op==='roomMeetPeer'){
   assert(!own.registered&&m.route===0);
   assert(m.ticket.startsWith(['FRM2',ips[j],port,''].join('|'))&&!routes.has(m.ticket),'wrong or reused route');
   routes.add(m.ticket);own.registered=true;
   return event(i,'meetRoute',{route:0,ok:true});
  }
  if(m.op==='roomMeetUse'){
   assert.equal(m.from,own.from);
   own.bound=true;
   return event(i,'meetUse',{from:m.from,ok:true});
  }
  if(m.op==='roomMeetConfirm'){
   assert(own.bound&&!own.confirmed);
   own.confirmed=true;confirmed[i]++;
   return;
  }
  assert.equal(m.op,'roomMeetSend');
  assert(m.route===-1?own.bound:m.route===0&&own.registered);
  const wire=Buffer.from(m.data,'base64url'),kind=wire[4];
  assert(wire.length>=33&&wire.length<=1200&&wire.toString('ascii',0,4)==='FRU2'&&kind>=1&&kind<=9);
  assert(!wire.includes('Борис')&&!wire.includes('Алиса')&&!wire.includes('дождётся'));
  if(kind>=7)assert.equal(wire.length,kind===7?118:150);
  if(kind===5){assert(own.confirmed&&wire.length===1073);captures[i]++;}
  history[i].add(kind);
  if(hold||!peer||peer.stopped)return;
  return event(j,'meetData',{from:peer.from,mode:'M',family:'IPv4',data:m.data});
 }
 return {snapshot,initial,native,confirmed,history,
  offline(){down=true;},
  reboot(){assert(scans===1&&approved.every(Boolean));down=false;restarted=true;},
  interrupt(){
   hold=true;
   return Promise.all([0,1].map(i=>event(i,'meetClosed',{reason:'changed'})));
  },
  release(){hold=false;},
  current:()=>sessions.map(s=>s?.sid),
  clean:view=>!!grant&&![grant,...ips].some(value=>JSON.stringify(view).includes(value))};
}
async function run(){
 const mobileWeb=process.env.FR_CONN_WEB;
 const incoming=process.env.FR_CONN_INCOMING==='1';
 const split=process.env.FR_CONN_SPLIT==='1';
 const remote=process.env.FR_CONN_REMOTE==='1';
 const pathMode=process.env.FR_CONN_PATHS==='1';
 const resumeMode=process.env.FR_CONN_RESUME==='1';
 const meetMode=process.env.FR_CONN_MEET==='1';
 const replyMode=meetMode&&process.env.FR_CONN_MEET_REPLY==='1';
 assert([incoming,split,remote,pathMode,meetMode,resumeMode].filter(Boolean).length<=1,'Choose one connection fixture');
 const vpnTest=split||remote, firstFamily=remote?'IPv6':'IPv4';
 let confirmed=false,copied='';
 assert(mobileWeb);
 const {participant,browser,server,errors,profiles}=await openClients();
 let stage='initialization',meeting=null;
 try{
  const [pc,phone]=await Promise.all([participant('PC'),participant('Android',{mobileWeb})]);
  const parties=[pc,phone],sids=['',''],work=[Promise.resolve(),Promise.resolve()];
  const attempts=[],captures=[0,0],proofs=[0,0],identities=[new Set(),new Set()];
  const until=async (ready,why)=>{
   const end=Date.now()+(resumeMode?15000:4000);
   while(!ready()){
    if(Date.now()>=end)throw Error(why);
    await phone.waitForTimeout(30);
   }
  };
  const repeated='Проверяем повторную доставку',queued='Это сообщение дождётся сети.';
  let pin,secret,initial,scanned,rotations=0,connected=false,deny=false,forged=false;
  // The native layer reports the VPN as the active network. Only the Wi-Fi
  // fixture has a usable local address in addition to the tunnel.
  let network=vpnTest?{...vpn,lanWithVpn:true,lanAvailable:split,vpnV6:remote,vpnTransport:remote?'mobile':'wifi'}:wifi;
  let addresses=[],permitTunnel=false,retryTag='',dropped=false,retries=0;
  function push(side,event){
   work[side]=work[side].then(()=>parties[side].evaluate(e=>window.FrameConnectEvent(e),event)).catch(e=>errors.push(e.message));
   return work[side];
  }
  const net=data=>{network=data;return push(1,{type:'network',...data});};
  const paths=pathMode?mockPaths(push,sids):null;
  const resume=resumeMode?mockResume(push,sids,captures):null;
  meeting=meetMode?mockMeeting(push,sids,captures,replyMode):null;
  const apk=process.env.FR_UPDATE_FIXTURE?require('node:fs').readFileSync(process.env.FR_UPDATE_FIXTURE):randomBytes(24957);
  const apkHash=createHash('sha256').update(apk).digest('hex');
  const installedVersion=Number(process.env.FR_PHONE_CODE||(pathMode?10:vpnTest?9:6)), nextVersion=installedVersion+1;
  let requests=0,taken=0;
  let usb=null;
  function native(i,raw){
   if(!raw.startsWith('{'))return;
   const {op,sid,ips,ticket,data,token:next,allowLan}=JSON.parse(raw);
   if(op==='roomInit')return push(i,{type:'init',...meetMode?{meetVersion:1,pathVersion:1}:pathMode?{pathVersion:1}:{},
    ...i?{...network,canListen:true}:{network:'ethernet',addresses,canJoin:true,dialVpn:false},...resume?.snapshot(i)});
   if(resume){
    const response=resume.native(i,JSON.parse(raw));
    if(op.startsWith('roomMeet'))return response;
   }
   if(meeting){
    if(op.startsWith('roomMeet'))return meeting.native(i,JSON.parse(raw));
    if(op.startsWith('room'))assert(['roomScan','roomMic','roomMicStop','roomUsb'].includes(op),'unexpected operation in UDP-only session: '+op);
   }
   if(op.startsWith('roomPath')){
    assert(paths&&rotations===1&&proofs.every(n=>n===1),'paths require verified, confirmed peers');
    return paths.native(i,JSON.parse(raw));
   }
   if(op==='roomUsb'){
    assert.equal(i,1);
    const m=JSON.parse(raw);
    for(const value of [lan.ip,wan.ip,tunnel.ip,initial,pin,secret,'Алиса','Борис','FRC1','45432','45433',...sids]){
     if(value)assert(!raw.includes(value));
    }
    if(m.visible){
     assert(m.events.length<=16);
     const flags=['off','checking','ready','active','unavailable','lost'];
     assert(Object.keys(m).every(k=>['reverse','udp'].includes(k)?flags.includes(m[k]):
       ['op','visible','events','network','phase'].includes(k)||typeof m[k]==='boolean'));
    }else assert.deepEqual(m,{op:'roomUsb',visible:false});
    usb=m;
    return;
   }
   if(op.startsWith('roomApk')){
    const {id,offset,version,status,hash,size}=JSON.parse(raw);
    assert(connected&&rotations===1&&sid===sids[i]);
    if(op==='roomApkStart'){
     assert.equal(i,1);requests++;
     return push(1,{type:'apkNext',sid,id,offset:0,version:installedVersion});
    }
    assert.equal(offset,taken);
    if(op==='roomApk'){
     assert.equal(i,0);assert.equal(version,installedVersion);
     const block=apk.subarray(offset,offset+12288);
     return push(0,{type:'apkPart',sid,id,offset,...(requests===1?{status:'current'}:
      {status:'data',size:apk.length,hash:apkHash,version:nextVersion,data:block.toString('base64')})});
    }
    assert.equal(op,'roomApkPart');assert.equal(i,1);
    if(requests===1){
     assert.equal(status,'current');
     return push(1,{type:'apkDone',sid,id,status});
    }
    assert.equal(status,'data');assert.equal(version,nextVersion);
    assert.equal(size,apk.length);assert.equal(hash,apkHash);
    assert.equal(data,apk.subarray(offset,offset+12288).toString('base64'));
    taken+=Buffer.from(data,'base64').length;
    if(taken<size)return push(1,{type:'apkNext',sid,id,offset:taken,version:installedVersion});
    push(1,{type:'apkVerifying',sid,id});
    return push(1,{type:'apkDone',sid,id,status:'cancelled'});
   }
   if(op==='roomCheck'){
    assert.equal(i,0);
    return push(i,{type:'check',sid,ipv4:'ok',ipv6:'connectDenied'});
   }
   if(incoming&&op==='roomListen'){
    assert.equal(i,1);assert.equal(ips,undefined);
    pin=token();initial=secret=token();sids[1]=sid;
    return push(1,{type:'ticket',sid,ticket:['FRC1',pin,secret,'LV,192.168.23.11,45435'].join('|')});
   }
   if(incoming&&op==='roomCopy'){
    assert.equal(i,1);assert.equal(sid,sids[1]);
    copied=['FRC1',pin,secret,'LV,192.168.23.11,45435'].join('|');
    return push(1,{type:'copied',sid,ok:true});
   }
   if(incoming&&op==='roomJoin'){
    assert.equal(i,0);assert.equal(ticket,['FRM1','192.168.23.11','45435',pin,secret].join('|'));
    sids[0]=sid;connected=true;attempts.push('FRM1');
    push(1,{type:'open',sid:sids[1],epoch:1,mode:'L',family:'IPv4'});
    return push(0,{type:'open',sid,mode:'L',family:'IPv4',vpnBound:false,cellularBound:false});
   }
   if(incoming&&op==='roomConfirm'){
    assert.equal(i,1);assert.equal(JSON.parse(raw).epoch,1);assert.equal(rotations,1);
    confirmed=true;return;
   }
   if(op==='roomListen'){
    assert.equal(i,0);
    assert.deepEqual([...ips].sort(),addresses.map(a=>a.ip).sort(),'all available paths should be selected automatically');
    pin=token();initial=secret=token();sids[0]=sid;
    const list=ips.map(ip=>ip===lan.ip?'LV,'+lan.ip+',45432':ip===wan.ip?'MV,'+wan.ip+',45433':'V,'+tunnel.ip+',45434').join(';');
    return push(i,{type:'ticket',sid,ticket:['FRC1',pin,secret,list].join('|')});
   }
   if(op==='roomScan')return push(i,{type:'scan',ticket:scanned});
   if(op==='roomJoin'){
    const [kind,ip,,cert,access]=ticket.split('|');
    assert(pin===cert&&secret===access,'unexpected TLS pin or admission token');
    attempts.push(kind);
    assert.equal(i,1);
    assert.equal(allowLan,split?true:undefined,'direct VPN LAN dial requires explicit consent');
    assert.equal(kind,split?'FRM1':({wifi:'FRM1',mobile:'FRM2',vpn:'FRM3'})[network.network],'network policy violation');
    if(remote)assert.equal(ip,wan.ip,'mobile VPN must use the public host via FRM3');
    const candidate=addresses.find(a=>a.ip===ip);
    assert(candidate,'unexpected address outside the invitation');
    if(kind==='FRM1')assert.equal(ip,lan.ip);
    if(kind==='FRM2')assert(ip===wan.ip&&network.mobileV6);
    if(kind==='FRM3')assert(candidate.family==='ipv4'?network.vpnV4:network.vpnV6);
    push(i,{type:'progress',sid,stage:'binding'});
    // An active VPN may have IPv4 while excluding every offered IPv4 destination.
    if(kind==='FRM3'&&candidate.family==='ipv4'&&!(candidate===tunnel&&permitTunnel)){
     return push(i,{type:'closed',sid,reason:'vpnroute',routeIssue:candidate===tunnel?'self':'excluded'});
    }
    const mode={FRM1:'L',FRM2:'M',FRM3:'V'}[kind];
    sids[1]=sid;connected=true;
    for(const stage of ['tcp','tls','admission'])push(1,{type:'progress',sid,stage});
    for(const stage of ['incoming','admission'])push(0,{type:'progress',sid:sids[0],stage});
    push(0,{type:'open',sid:sids[0],mode,family:ip===wan.ip?'IPv6':'IPv4'});
    return push(1,{type:'open',sid,cellularBound:mode==='M',vpnBound:mode==='V',...split?{lanWithVpn:true}:{}});
   }
   if(op==='roomRotate'){
    assert(next!==initial&&next.length===64);secret=next;rotations++;
    if(incoming){assert.equal(i,1);assert.equal(JSON.parse(raw).epoch,1);}
    return push(i,{type:'rotated',sid,...incoming?{epoch:1}:{}});
   }
   if(op==='roomSend'&&connected&&sid===sids[i]){
    if(incoming&&i===1)assert.equal(JSON.parse(raw).epoch,1);
    const msg=JSON.parse(Buffer.from(data,'base64url'));
    resume?.initial(i,msg);
    if(msg.t==='audio')captures[i]++;
    if(paths&&msg.t==='invite')paths.call(msg.id);
    if(msg.t==='hello'){
     identities[i].add(msg.pub);
     if(paths)assert.equal(msg.pathVersion,1);
     if(vpnTest){assert.equal(msg.mode,split?'L':'V');assert.equal(msg.family,firstFamily);}
    }
    if(msg.t==='proof'){
     assert(typeof msg.signature==='string'&&msg.signature.length===86);
     proofs[i]++;
    }
    const chat=msg.t==='friend'&&msg.packet?.op==='chat'&&msg.packet.body;
    if(i===0&&chat?.op==='begin'&&chat.body?.text===repeated){
     if(retryTag)assert.equal(chat.tag,retryTag);
     retryTag=chat.tag;retries++;
    }
    if(i===1&&chat?.op==='ack'&&chat.tag===retryTag&&attempts.length===1){
     dropped=true;
     return;
    }
    if(forged&&i===1&&msg.t==='proof')msg.signature='A'.repeat(86);
    return push(1-i,{type:'data',sid:sids[1-i],...incoming&&i===0?{epoch:1}:{},data:Buffer.from(JSON.stringify(msg)).toString('base64url')});
   }
   if(op==='roomMic')return push(1,{type:'mic',ok:!deny});
   if((op==='roomClose'||op==='roomDrop')&&connected&&sid===sids[i]){
    connected=false;
    const host=incoming?1:0;
    push(host,{type:'lost',sid:sids[host],reason:'closed',...incoming?{epoch:1}:{}});
    push(1-host,{type:'closed',sid:sids[1-host],reason:'changed'});
   }
  }
  for(const [i,p] of parties.entries()){
   p.on('request',r=>{
    const url=new URL(r.url());
    if(['http:','https:','ws:','wss:'].includes(url.protocol)&&url.hostname!=='127.0.0.1')
     errors.push('external request in Mesh-only shell');
   });
   await p.exposeFunction('fakeMesh',async line=>{
    try{await native(i,line);}catch(e){errors.push(e.message);console.error(e.message);}
   });
   await p.addInitScript(({phone,version,meetMode,resumeMode})=>{
    window.frameRoomMeshOnly=true;
    if(meetMode||resumeMode){
     window.addEventListener('DOMContentLoaded',()=>{
      const ui=window.FrameConnectUI;
      window.FrameConnectUI=opts=>{
       opts.api.observe(({phase,hosting,meeting,meetPaired,expected,peer,automatic,ticket,code,verificationCode})=>{
        window.meetingPeer=peer?.id;
        window.meetState={phase,hosting,meeting,meetPaired,expected:!!expected,automatic};
        if(automatic&&(ticket||code||verificationCode||phase==='confirm'))window.unexpectedPrompt=true;
       });
       return ui(opts);
      };
     });
     // Observe real completed signatures and successful verifications only.
     window.proofCounts={sign:0,verify:0};
     for(const method of ['sign','verify']){
      const original=SubtleCrypto.prototype[method];
      SubtleCrypto.prototype[method]=async function(...args){
       const result=await original.apply(this,args);
       if(result&&args[0]?.name==='ECDSA')window.proofCounts[method]++;
       return result;
      };
     }
    }
    const postMessage=value=>{void window.fakeMesh(value);};
    if(phone){
     Object.defineProperty(navigator,'userAgent',{value:'Android FrameRoomCompanion/1'});
     window.MeshAndroid={postMessage};
     window.frameRoomApkVersion=version;
    }else{
     window.frameRoomConnect=true;
     window.chrome.webview={postMessage,addEventListener(){}};
    }
    window.played=0;
    const start=AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start=function(...args){
     if(this.buffer?.sampleRate===16000&&this.buffer.length===512&&this.buffer.getChannelData(0).some(x=>x!==0))played++;
     return start.apply(this,args);
    };
   },{phone:!!i,meetMode,resumeMode,version:resumeMode?'0.3.9':meetMode?'0.3.8':pathMode?'0.3.7':vpnTest||incoming?'0.3.6':installedVersion===8?'0.3.5':installedVersion===7?'0.3.4':'0.3.3'});
   await p.reload();
  }
  const lumo=selector=>pc.locator('#frameLumo '+selector).first();
  const act=name=>lumo('[data-do="'+name+'"]:visible').click();
  const me=()=>phone.evaluate(()=>FrameLocalProfile.read());
  const noFallback=async()=>{
   assert.equal(profiles.size,0,'Mesh-only shell must not publish any stream');
   for(const p of parties)assert(await p.evaluate(()=>!window.discoveries&&!fixture.pcs.length),'unexpected discovery or WebRTC fallback');
   assert.deepEqual(errors,[]);
  };
  const automatic=async()=>{
   await see(pc,'#listen:enabled');
   assert.equal(await pc.locator('#frame-connect #conversation :is(input[type=checkbox],input[type=radio],#reveal,#addresses input)').count(),0,
    'there must be no manual address selection or reveal control');
  };
  const scan=async()=>{
   await see(pc,'#qr');
   const [pixels,w]=await q(pc,'#qr').evaluate(c=>[
    Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data),c.width]);
   scanned=jsQR(Uint8ClampedArray.from(pixels),w,w)?.data;
   if(meeting){
    assert(scanned?.startsWith('FRU2|')&&scanned.endsWith(replyMode?'|':'LV,'+lan.ip+',51001'),'meeting QR not decoded');
    return click(phone,'#scan');
   }
   assert(scanned?.startsWith('FRC1|')&&scanned.includes(initial),'QR not decoded');
   assert(scanned.includes('LV,'+lan.ip+','));
   assert.equal(scanned.includes('MV,'+wan.ip+','),addresses.includes(wan));
   assert.equal(scanned.includes(';V,'+tunnel.ip+','),addresses.includes(tunnel));
   await click(pc,'#revealCode');
   assert(await q(pc,'#codeContent').inputValue()===scanned);
   await click(pc,'#revealCode');
   await click(phone,'#scan');
  };
  const online=async label=>{
   await phone.locator('#peerPresence').filter({hasText:label}).waitFor();
   await phone.locator('#thread #call:enabled').waitFor();
   await lumo('.topbar [data-do=join]').waitFor();
   for(const p of parties)assert(await q(p,'#conversation').isHidden());
  };
  const moreAudio=()=>Promise.all(parties.map(async p=>{
   const played=await p.evaluate(()=>window.played);
   await p.waitForFunction(base=>window.played>=base+8,played);
  }));
  const stopped=async()=>{
   for(const p of parties)await p.waitForFunction(()=>fixture.noise.every(n=>n.track.readyState==='ended'));
  };
  stage='main profile';
  await act('setup');
  await pc.fill('#nickname','Алиса');
  await act('saveIdentity');
  await lumo('.rail-profile:has-text("Алиса") [data-do=settings]').click();
  await lumo('#dialog [data-do=meshTalk]').click();
  await see(pc,'#listen:disabled');
  await q(pc,'#netHint').filter({hasText:/нет доступной сети/}).waitFor();
  addresses=remote?[lan,wan]:[lan]; // the setup sheet must recover on its own

  stage='create independent offline Android profile';
  await phone.locator('#createProfile').waitFor();
  await shot(phone,'start');
  await phone.click('#createProfile');
  await phone.fill('#profileName','Борис');
  await phone.click('#avatars [data-face="7"]');
  await shot(phone,'editor');
  await phone.click('#saveProfile');
  await phone.locator('#localHome').waitFor();
  const account=await me();
  assert(account.face===7&&account.name==='Борис'&&/^[a-f0-9]{32}$/.test(account.id));
  assert(await phone.evaluate(async()=>{try{await FrameLocalProfile.create('Дубль',0);return false;}catch{return true;}}));
  await phone.reload();
  await phone.locator('#localHome').waitFor();
  assert.equal((await me()).id,account.id);
  assert.equal(await phone.evaluate(()=>fixture.noise.length),0);
  await phone.click('#localProfile');
  assert(await phone.isDisabled('#checkUpdate'));
  await phone.click('#localSettings .close');
  await phone.click('#openConversation');
  await see(phone,'#ticket');
  await automatic();
  await shot(phone,'profile');
  await shot(pc,'invite');

  if(meeting){
   stage='one-scan UDP-only meeting and mutual signatures';
   for(const p of parties)await p.evaluate(()=>{window.proofCounts={sign:0,verify:0};});
   await click(pc,'#meet');
   await scan();
   if(replyMode){
    stage='no advertised endpoint, Android reply and Windows manual entry';
    await see(phone,'#qr');
    await q(phone,'#ticket').waitFor({state:'hidden'});
    assert(meeting.counts.every(c=>c.every(n=>!n)),'no peer endpoint before reply');
    await click(phone,'#copyTicket');
    await until(meeting.copied,'Android meeting reply');
    await q(pc,'#ticket').fill(meeting.copied());
    await click(pc,'#join');
   }
  }else if(resume){
   stage='initial TLS pairing for automatic return';
   await click(pc,'#listen');
   await scan();
  }else if(paths){
   stage='authenticated initial Wi-Fi path';
   for(const p of parties)await see(p,'#pathHint');
   await click(pc,'#listen');
   await scan();
  }else if(vpnTest){
   stage=split?'VPN over Wi-Fi, explicit LAN consent':'VPN over cellular, public address';
   const permission=state=>see(phone,'#allowLan[aria-checked="'+state+'"]');
   await permission(false);
   if(split){
    await click(phone,'#allowLan');
    await permission(true);
    // Local consent must survive reopening this user's add-friend sheet.
    await click(phone,'#close');
    await phone.locator('#frame-connect').waitFor({state:'detached'});
    await phone.click('#openConversation');
    await permission(true);
   }else await see(pc,'#exposure');
   assert.deepEqual(attempts,[]);
   await click(pc,'#listen');
   await scan();
  }else if(incoming){
   stage='Android invitation and Windows dial';
   await click(phone,'#listen');
   await see(phone,'#qr');
   await click(phone,'#copyTicket');
   await until(()=>copied,'copy on Android');
   await q(pc,'#ticket').fill(copied);
   await click(pc,'#join');
  }else{
   stage='LAN-only QR over cellular';
   await click(pc,'#listen');
   await net(cellular);
   await scan();
   await see(phone,'#setupNote.error');
   assert.deepEqual(attempts,[],'a local-only QR cannot dial over 4G');
   assert.equal((await me()).contacts.length,0);
   for(const p of parties){
    await click(p,'#inspectNetwork');
    if(p===pc)await p.waitForFunction(()=>document.querySelector('#frame-connect').shadowRoot.getElementById('networkResult').value.includes('10013'));
    const report=await q(p,'#networkResult').inputValue();
    assert.match(report,p===pc?/не зафиксировал входящего TCP/:/wrongmode/);
    for(const value of [lan.ip,wan.ip,initial,pin,'Алиса','Борис','FRC1','45432'])assert(!report.includes(value));
    if(p===phone)await shot(phone,'route-mobile');
    else if(process.env.FR_CONN_OUT)await q(pc,'#networkLog').screenshot({path:path.join(process.env.FR_CONN_OUT,'route-pc.png')});
    await click(p,'#closeLog');
   }
   await noFallback();
   await click(phone,'#cancel');
   // Only the native inventory changes. The user does not choose an IP family.
   addresses=[lan,wan,tunnel];
   await click(pc,'#cancel');
   await net(wifi);
   await see(phone,'#ticket');
   await automatic();
   console.log('PASS 4G rejects LAN-only QR before TCP, no friend or external fallback');

   stage='combined QR, automatic scan and signatures';
   await see(pc,'#exposure');
   await shot(pc,'auto-public');
   await click(pc,'#listen');
   await scan();
  }
  await Promise.all(parties.map(p=>see(p,'#approve')));
  if(meeting){
   assert.deepEqual(attempts,[]);
   assert.deepEqual(meeting.confirmed,[false,false]);
   for(const p of parties){
    const counts=await p.evaluate(()=>window.proofCounts);
    assert(counts.sign>0&&counts.verify>0,'missing ECDSA identity proof on UDP');
   }
  }else{
   assert.deepEqual(attempts,[remote?'FRM3':'FRM1']);
   assert.deepEqual(proofs,[1,1]);
  }
  const codes=await Promise.all(parties.map(p=>q(p,'#digits').textContent()));
  assert(codes[0]===codes[1]&&/^\d{6}$/.test(codes[0]));
  await click(pc,'#approve');
  assert.equal((await me()).contacts.length,0);
  assert(await phone.locator('#thread').isHidden());
  await click(phone,'#approve');
  await online(meeting?'UDP':firstFamily);
  if(vpnTest){
   assert.match(await phone.textContent('#peerPresence'),split?/Локальная сеть при VPN/:/VPN · IPv6/);
   console.log(split?'PASS VPN over Wi-Fi, persisted consent, direct FRM1 with native LAN confirmation':
    'PASS mobile VPN, no LAN opt-in, public FRM3 IPv6 only');
  }
  const contacts=(await me()).contacts;
  if(meeting){
   await until(()=>meeting.confirmed.every(Boolean),'missing native UDP confirmation');
   assert.equal(rotations,0);
   assert(meeting.counts.every(c=>c[1]&&c[2]&&c[3]&&c[4]));
  }else{
   assert.equal(rotations,1);
   assert(identities.every(set=>set.size===1));
   assert.equal(digest([...identities[1]][0]),account.id);
  }
  const pcId=meeting?contacts[0]?.id:digest([...identities[0]][0]);
  assert(pcId&&pcId!==account.id);
  assert(contacts.length===1&&contacts[0].id===pcId&&contacts[0].name==='Алиса');
  assert.equal(await phone.textContent('#peerName'),'Алиса');
  assert.equal(await q(phone,'#ticket').inputValue(),'');
  await noFallback();
  if(meeting){
   assert(await pc.evaluate(id=>window.meetingPeer===id,account.id));
   assert(await phone.evaluate(id=>window.meetingPeer===id,pcId));
   const role=await pc.evaluate(()=>window.meetState.hosting)?'PC':'Android';
   console.log('PASS '+(replyMode?'FRU2 reply':'one FRU2 scan')+', two WebCrypto identity proofs and six matching digits, UDP host '+role);
  }
  else console.log('PASS main shells, independent identities, '+(incoming?'Android invitation and Windows code':'automatic QR')+', mutual confirmation, admission rotation');

  stage='request an update from the paired PC';
  await phone.click('#back');
  await phone.click('#localProfile');
  assert.equal(requests,0);
  if(incoming||meeting){
   if(incoming)assert(confirmed);
   assert(await phone.isDisabled('#checkUpdate'));
  }else{
   assert(await phone.isEnabled('#checkUpdate'));
   if(process.env.FR_CONN_OUT){
    // Use a neutral input mask in this crop. The simulated profile ID is not
    // part of the feature and the page behind the dialog stays out of frame.
    await phone.locator('#localSettings').screenshot({animations:'disabled',
     path:path.join(process.env.FR_CONN_OUT,'update-ready.png'),
     mask:[phone.locator('#profileCode')],maskColor:'#f2f3fa'});
   }
   await phone.click('#checkUpdate');
   await phone.locator('#apkDetails').filter({hasText:/последняя версия/}).waitFor();
   assert.equal(taken,0);
   await phone.click('#checkUpdate');
   await phone.locator('#apkDetails').filter({hasText:/отменено/}).waitFor();
   assert.equal(taken,apk.length);assert.equal(requests,2);
  }
  await phone.click('#localSettings .close');
  await phone.locator('#contacts [data-contact="'+pcId+'"]').click();
  await online(meeting?'UDP':firstFamily);
  await noFallback();
  if(meeting)console.log('PASS UDP-only connection does not enable APK requests');
  else if(incoming)console.log('PASS incoming Android confirmed, APK request disabled');
  else console.log('PASS manual Android update, current version, '+taken+' bytes, installer cancellation, no third party');
  const send=async(p,value)=>{
   if(p===pc){
    const field=lumo('#compose');
    await field.fill(value);await field.press('Enter');
   }else{
    await phone.fill('#thread #compose',value);
    await phone.click('#thread #send');
   }
  };
  const entry=(p,text)=>p.locator(p===pc?'#frameLumo .history .entry':'#messages .message').filter({hasText:text});
  const delivered=(p,text)=>entry(p,text).locator(p===pc?'.msg-state:is(.delivered,.read)':'time:is(.delivered,.read)').waitFor();
  stage='ordinary chat';
  const first='Привет! Слышно меня?',reply='Привет! Давай проверим звонок 🎧';
  if(meeting)meeting.loseNext();
  await send(pc,first);
  await entry(phone,first).waitFor();
  await delivered(pc,first);
  if(meeting){
   assert(meeting.retried(),'encrypted chat record should be retried after loss');
   assert.equal(await entry(phone,first).count(),1);
  }
  await send(phone,reply);
  await entry(pc,reply).waitFor();
  await delivered(phone,reply);
  if(resume){
   stage='save an offline message before both clients restart';
   assert(await phone.evaluate(id=>FrameLocalProfile.hasResume(id),pcId));
   assert(resume.clean(await me()),'private discovery fields leaked into the phone contact card');
   connected=false;resume.offline();
   await Promise.all([push(0,{type:'lost',sid:sids[0],reason:'changed'}),push(1,{type:'closed',sid:sids[1],reason:'changed'})]);
   await phone.locator('#restoreBar.retrying').waitFor();
   assert(await phone.isDisabled('#call'));
   assert(await phone.isHidden('#restore'),'an automatic search must not ask to reconnect manually');
   await send(phone,queued);
   await entry(phone,queued).locator('time.pending').waitFor();
   assert.equal(await entry(pc,queued).count(),0);
   await Promise.all(work);
   stage='both apps start automatically with their own saved profiles';
   resume.reboot();
   await Promise.all(parties.map(p=>p.reload()));
   await phone.locator('#localHome').waitFor();
   const recovered=async count=>{
    await until(()=>resume.confirmed.every(n=>n===count),'automatic meeting was not confirmed on both devices');
    for(const p of parties)await p.waitForFunction(()=>window.meetState?.phase==='online');
    const states=await Promise.all(parties.map(p=>p.evaluate(()=>({state:window.meetState,
     peer:window.meetingPeer,prompt:!!window.unexpectedPrompt,proofs:window.proofCounts}))));
    assert.notEqual(states[0].state.hosting,states[1].state.hosting,'exactly one elected UDP host');
    for(const [i,{state,peer,prompt,proofs}] of states.entries()){
     assert(state.automatic&&state.meeting&&!prompt);
     assert(proofs.sign>=count&&proofs.verify>=count,'new signatures required after every restart or handover');
     assert(peer===(i?pcId:account.id),'wrong recovered friend');
     assert(await q(parties[i],'#conversation').isHidden());
    }
    assert.deepEqual(attempts,['FRM1']);assert.equal(rotations,1);
    await noFallback();
   };
   // Neither opening a contact nor pressing a retry button may be needed.
   await recovered(1);
   assert(await phone.locator('#thread').isHidden(),'incoming presence must not navigate to the chat');
   await phone.click('#localProfile');
   assert(await phone.isDisabled('#checkUpdate'),'restored UDP session must not offer APK transfer');
   await phone.click('#localSettings .close');
   const card=await me();
   assert(card.id===account.id&&card.contacts.length===1&&card.contacts[0].id===pcId&&resume.clean(card));
   assert(resume.history.some(kinds=>kinds.has(7))&&resume.history.some(kinds=>kinds.has(8))&&resume.history.some(kinds=>kinds.has(9)));
   await phone.locator('#contacts [data-contact="'+pcId+'"]').click();
   await online('UDP');
   await entry(pc,queued).waitFor();
   await delivered(phone,queued);
   for(const p of parties)for(const text of [first,reply,queued])assert.equal(await entry(p,text).count(),1);
   console.log('PASS automatic return after both app reloads, original contact, queued message and receipt without a new QR');

   stage='automatic recovery on a new pair of UDP sessions';
   const original=resume.current(),later='Второе сообщение дождётся связи';
   await resume.interrupt();
   await phone.locator('#restoreBar.retrying').waitFor();
   await send(phone,later);
   await entry(phone,later).locator('time.pending').waitFor();
   await until(()=>resume.current().every((sid,i)=>sid&&sid!==original[i]),'UDP sessions were not replaced');
   const fresh=resume.current();
   await Promise.all(original.map((sid,i)=>push(i,{type:'meetClosed',sid,reason:'invalid'})));
   assert.equal(await entry(pc,later).count(),0);
   resume.release();
   await recovered(2);
   assert(resume.current().every((sid,i)=>sid===fresh[i]),'stale events restarted the new session');
   await online('UDP');
   await entry(pc,later).waitFor();
   await delivered(phone,later);
   assert.equal(await entry(pc,later).count(),1);
   await send(pc,'Снова на связи');
   await entry(phone,'Снова на связи').waitFor();
   await delivered(pc,'Снова на связи');
   console.log('PASS automatic handover with fresh session IDs, stale event ignored, queue and two-way receipts');
  }
  await shot(phone,'chat');
  await lumo('.topbar [data-do=meshTalk]').click();
  await see(pc,'#details');
  assert((await q(pc,'#routeNow').textContent()).includes(meeting||resume?'UDP':firstFamily));
  if(meeting){
   assert(await q(pc,'#detailReverse').isHidden());
   await click(pc,'#inspectActive');
   const report=await q(pc,'#networkResult').inputValue();
   assert.match(report,/Встречное подключение/);
   for(const value of [lan.ip,'192.168.23.11','FRU2','Алиса','Борис','TCP','TLS',...scanned.split('|').slice(2,4)])assert(!report.includes(value));
   await click(pc,'#closeLog');
  }
  if(paths){
   stage='path negotiation and source port remapping';
   await until(paths.ready,'secondary streams were not confirmed');
   for(const list of paths.controls)assert.deepEqual(list,['challenge','proof','armed']);
   await q(pc,'#detailReverse').filter({hasText:'В резерве'}).waitFor();
   await q(pc,'#detailUdp').filter({hasText:'Готов'}).waitFor();
  }
  await click(pc,'#dismissDetails');

  stage='ordinary voice call';
  await lumo('.topbar [data-do=join]').click();
  await phone.locator('#incomingCall[open] #accept').waitFor();
  assert.equal(await phone.evaluate(()=>fixture.noise.length),0);
  assert.deepEqual(captures,[0,0]);
  await shot(phone,'incoming');
  await phone.click('#accept');
  await phone.locator('#voiceBar #mute').waitFor();
  await lumo('.dock [data-do=mic]:not(.off)').waitFor();
  await Promise.all(parties.map(p=>p.waitForFunction(()=>window.played>=8)));
  await shot(pc,'voice');await shot(phone,'voice-android');
  if(paths){
   stage='authenticated UDP voice and fallback to primary TLS';
   assert(paths.udpVoice.every(n=>n>=8));
   assert.deepEqual(captures,[0,0],'unexpected TLS audio before UDP failure');
   await phone.click('#peerStatus');
   await q(phone,'#detailUdp').filter({hasText:'Передаёт звук'}).waitFor();
   await click(phone,'#inspectActive');
   assert.match(await q(phone,'#udpCounts').textContent(),/отправлено\s[1-9]\d*.*получено\s[1-9]\d*/);
   assert.match(await q(phone,'#networkResult').inputValue(),/Прямой UDP · используется/);
   await click(phone,'#closeLog');
   await click(phone,'#dismissDetails');
   // Only one endpoint sees the local UDP failure. TLS must notify its peer.
   if(process.env.FR_CONN_SILENCE==='1')paths.silence();
   else await paths.event(0,'pathDown',{kind:'udp',reason:'io'});
   await until(()=>captures.every(n=>n>=4),'no return to primary TLS audio');
   const stoppedUdp=[...paths.udpVoice];
   await moreAudio();
   assert.deepEqual(paths.udpVoice,stoppedUdp);
   assert.deepEqual(paths.backVoice,[0,0]);
   console.log('PASS authenticated UDP audio both directions, NAT source port update, live fallback to primary TLS');
  }
  await phone.click('#mute');
  await phone.locator('#mute[aria-pressed=true]').waitFor();
  await phone.waitForTimeout(175);
  const before=[...captures];
  await phone.waitForTimeout(260);
  assert.equal(captures[1],before[1]);assert(captures[0]>before[0]);
  await phone.click('#mute');await phone.waitForTimeout(280);assert(captures[1]>before[1]);
  await phone.click('#peerStatus');
  await see(phone,'#details');
  assert(!/^0,0/.test(await q(phone,'#receivedFrames').textContent()));
  await click(phone,'#dismissDetails');
  console.log('PASS ordinary chat and receipts, caller/receiver consent, synthetic audio both directions, mute/unmute');

  if(resume){
   stage='end a call after automatic return';
   assert(resume.history.every(kinds=>kinds.has(5)));
   await phone.click('#hangup');await online('UDP');await stopped();
   await noFallback();
   console.log('PASS call on the recovered automatic session, both audio directions and microphone release');
   return;
  }
  if(meeting){
   stage='end UDP-only call and conversation';
   assert(meeting.counts.every(c=>c[5]>=8));
   await phone.click('#hangup');
   await online('UDP');
   await stopped();
   await phone.click('#peerStatus');
   await click(phone,'#disconnect');
   await click(phone,'#confirmLeave');
   for(const p of parties)await p.locator('#frame-connect').waitFor({state:'detached'});
   await until(()=>meeting.stopped.every(Boolean),'native UDP sockets did not close');
   assert(meeting.counts[1][6]>0);
   assert.deepEqual(attempts,[]);assert.equal(requests,0);
   await noFallback();
   console.log('PASS encrypted UDP record retry, voice, hangup and disconnect, no TCP or APK');
   return;
  }
  if(paths){
   stage='single primary path loss, reverse switch and delivery receipt';
   // Stop both directions of the old stream, notifying only the host. The
   // phone must switch on peer control, without any local loss notification.
   connected=false;
   const lostHangup=process.env.FR_CONN_LOST_HANGUP==='1';
   if(lostHangup){
    await phone.click('#hangup');
    await phone.locator('#thread #call:enabled').waitFor();
   }
   await push(0,{type:'lost',sid:sids[0],reason:'io'});
   await phone.locator('#peerPresence').filter({hasText:'Обратный TLS'}).waitFor();
   if(lostHangup){
    await stopped();
    assert.deepEqual(paths.backVoice,[0,0]);
    console.log('PASS lost hangup during failover stops both microphones');
   }else{
    await until(()=>paths.backVoice.every(n=>n>=8),'no audio on the reverse TLS stream');
    await moreAudio();
   }
   for(const list of paths.controls)assert.deepEqual(list,['challenge','proof','armed','switch']);
   await phone.click('#peerStatus');
   await q(phone,'#detailReverse').filter({hasText:'Основной'}).waitFor();
   assert(await q(phone,'#detailUdp').isHidden());
   assert.equal(await q(phone,'#restores').textContent(),'1');
   await click(phone,'#dismissDetails');
   if(await lumo('#compose').isHidden())await lumo('.dock [data-do=toggleChat]').click();
   await send(pc,paths.afterSwitch);
   await entry(phone,paths.afterSwitch).waitFor();
   await delivered(pc,paths.afterSwitch);
   assert(paths.delivered(),'missing reverse chat receipt');
   assert.deepEqual(attempts,['FRM1']);
   assert.equal(rotations,1);
   await noFallback();
   console.log('PASS one-sided primary loss, reverse TLS switch, chat and delivery receipt without a new dial');
   if(!lostHangup)await phone.click('#hangup');
   await stopped();
   await phone.click('#peerStatus');
   await click(phone,'#disconnect');
   await click(phone,'#confirmLeave');
   for(const p of parties)await p.locator('#frame-connect').waitFor({state:'detached'});
   await noFallback();
   console.log('PASS intentional reverse close delivered to both ends');
   return;
  }
  if(incoming||vpnTest){
   assert.deepEqual(attempts,[remote?'FRM3':'FRM1']);
   await noFallback();
   return;
  }
  stage='reconnect and queue';
  if(await lumo('#compose').isHidden())await lumo('.dock [data-do=toggleChat]').click();
  await send(pc,repeated);
  await entry(phone,repeated).waitFor();
  await until(()=>dropped,'expected ACK from Android');
  const oldSid=sids[1];
  await net(offline);
  await phone.locator('#restoreBar.retrying').waitFor();
  await stopped();
  assert(dropped,'the duplicate-delivery scenario must suppress an actual friend ACK');
  await send(phone,queued);
  await entry(phone,queued).locator('time.pending').waitFor();
  await net({...cellular,mobileV6:false,mobileV4:true,cellAddressV4:true,cellAddressV6:false,cellRouteV4:true,cellRouteV6:false});
  await phone.locator('#homeError').filter({hasText:/IPv6/}).waitFor();
  await phone.click('#peerStatus');
  await click(phone,'#inspectActive');
  const clash=await q(phone,'#networkResult').inputValue();
  assert.match(clash,/noipv6/);assert.match(clash,/Маршруты IP · IPv4/);
  assert.match(clash,/Адреса телефона · IPv4\nМаршруты оператора · IPv4/);
  assert.match(clash,/нет подходящего адреса IPv6/);
  await shot(phone,'route-mismatch');
  await net({...cellular,blocked:true});
  await phone.waitForFunction(()=>document.querySelector('#frame-connect').shadowRoot.getElementById('networkResult').value.includes('ограничен Android'));
  assert.deepEqual(attempts,['FRM1']);
  await click(phone,'#closeLog');
  await click(phone,'#dismissDetails');
  assert.deepEqual(attempts,['FRM1']);
  await net(cellular);
  await online('Мобильная');
  await delivered(pc,repeated);
  await delivered(phone,queued);
  await entry(pc,queued).waitFor();
  await until(()=>retries>=2,'the same envelope should be retried after loss of its ACK');
  assert.equal(await entry(phone,repeated).count(),1);
  await push(1,{type:'closed',sid:oldSid,reason:'pin'});
  assert.deepEqual(attempts,['FRM1','FRM2']);
  const switchTo=async(network,label)=>{
   await net(network);
   await phone.locator('#restoreBar.retrying').waitFor();
   await online(label);
  };
  // A private-only VPN with no permitted route is not permission to try LAN or cellular.
  await net({...vpn,vpnV6:false});
  await phone.locator('#restoreBar.retrying').waitFor();
  await until(()=>attempts.length>=4,'missing automatic VPN fallback');
  await phone.locator('#homeError').filter({hasText:/туннеля ПК/}).waitFor();
  assert.deepEqual(attempts,['FRM1','FRM2','FRM3','FRM3']);
  await phone.click('#peerStatus');
  await click(phone,'#inspectActive');
  const blocked=await q(phone,'#networkResult').inputValue();
  assert.match(blocked,/vpnroute/);
  assert.match(blocked,/Туннель ПК.*vpnroute[\r\n]+Проверка VPN · self/);
  assert.match(blocked,/Проверка VPN · excluded/);
  assert.match(blocked,/Локальная сеть ПК · IPv4 · исключение/);
  assert.match(blocked,/Туннель ПК · IPv4 · совпадает с адресом телефона/);
  assert.match(blocked,/Публичный адрес ПК · IPv6 · нет маршрута IPv6/);
  assert.match(blocked,/За этот сеанс/);
  await until(()=>usb?.visible&&usb.network==='vpn','no foreground USB diagnostic');
  assert(usb.vpn4&&!usb.vpn6&&usb.tunnel4&&!usb.tunnel6&&usb.lan4&&!usb.public4&&usb.public6);
  assert(usb.events.some(e=>e.reason==='vpnroute'&&e.issue==='excluded'));
  assert(usb.events.some(e=>e.tunnel&&e.issue==='self'));
  assert.match(blocked,/только IPv4.*только IPv6/);
  assert.match(blocked,/Маршруты IP · IPv4(?:\r?\n|$)/);
  for(const value of [lan.ip,wan.ip,tunnel.ip,initial,pin,secret,'Алиса','Борис','FRC1','45432','45433'])assert(!blocked.includes(value));
  if(process.env.FR_CONN_OUT)await q(phone,'#networkLog').screenshot({path:path.join(process.env.FR_CONN_OUT,'route-vpn.png')});
  await click(phone,'#closeLog');
  await click(phone,'#dismissDetails');
  await until(()=>usb?.visible===false,'USB report remained available');
  console.log('PASS USB route flags, no raw addresses, profile, invitation or sid, closed panel clears report');
  // Let the normal first retry deadline (800 ms) pass. The absence of a VPN
  // route is stable until a native network change, so there is nothing to dial.
  await phone.waitForTimeout(1300);
  assert.deepEqual(attempts,['FRM1','FRM2','FRM3','FRM3'],'repeated blocked VPN attempts or fallback');
  assert(!connected);
  await noFallback();
  permitTunnel=true;
  await switchTo({...vpn,vpnV6:false},'VPN');
  assert.deepEqual(attempts.slice(-2),['FRM3','FRM3']);
  const count=attempts.length;
  await net(vpn);
  await phone.waitForTimeout(340);
  assert.equal(attempts.length,count,'another address family changing must not tear down the active route');
  connected=false;
  await push(0,{type:'lost',sid:sids[0],reason:'closed'});
  await push(1,{type:'closed',sid:sids[1],reason:'vpnchanged'});
  await switchTo({...vpn,vpnV4:false},'VPN');
  await switchTo(wifi,'Локальная');
  await stopped();
  assert.deepEqual(attempts,['FRM1','FRM2','FRM3','FRM3','FRM3','FRM3','FRM1']);
  assert.equal(rotations,1);
  assert(identities.every(set=>set.size===1));
  await phone.click('#peerStatus');
  await see(phone,'#details');
  assert.equal(await q(phone,'#restores').textContent(),'4');
  await shot(phone,'diagnostics');
  await click(phone,'#dismissDetails');
  console.log('PASS offline queue, deduplication, stale events, IPv4/IPv6 mismatch, mobile, VPN failure, VPN change, LAN, no automatic mic');

  stage='decline, denied microphone and background';
  await phone.click('#call');
  await lumo('#dialog [data-do=decline]').click();
  await online('IPv4');await stopped();
  deny=true;
  await phone.click('#call');
  await phone.locator('#homeError').filter({hasText:/микрофон/i}).waitFor();
  await online('IPv4');await stopped();
  deny=false;
  await phone.click('#call');
  await lumo('#dialog [data-do=accept]').click();
  await phone.locator('#voiceBar #mute').waitFor();
  await push(1,{type:'background'});
  await online('IPv4');await stopped();
  await push(1,{type:'foreground'});
  await noFallback();

  stage='manual close and offline outbox';
  await phone.click('#peerStatus');
  await click(phone,'#disconnect');
  await click(phone,'#confirmLeave');
  for(const p of parties)await p.locator('#frame-connect').waitFor({state:'detached'});
  await phone.locator('#restore').waitFor();
  const afterRestart='Останется после перезапуска';
  await send(phone,afterRestart);
  await entry(phone,afterRestart).locator('time.pending').waitFor();
  await Promise.all(work);
  await Promise.all(parties.map(p=>p.reload()));
  await phone.locator('#localHome').waitFor();
  assert.equal((await me()).id,account.id);
  await phone.locator('#contacts [data-contact="'+pcId+'"]').click();
  await lumo('.navlist [data-val=friends]').click();
  await lumo('.friend-row:has-text("Борис") [data-do=dm]').click();
  for(const p of parties)for(const text of [first,reply,repeated,queued]){
   await entry(p,text).waitFor();
   assert.equal(await entry(p,text).count(),1);
  }
  await entry(phone,afterRestart).locator('time.pending').waitFor();
  assert.equal(await entry(pc,afterRestart).count(),0);
  assert(await phone.locator('#thread #call').isDisabled());
  await noFallback();

  stage='manual reconnect to verified contact';
  await lumo('.topbar [data-do=meshTalk]').click();
  await phone.click('#restore');
  await see(phone,'#ticket');
  assert.equal(await q(phone,'#title').textContent(),'Алиса');
  assert.equal(await q(phone,'#ticket').inputValue(),'');
  await automatic();
  await click(pc,'#listen');
  await see(pc,'#qr');
  await click(pc,'#revealCode');
  const manual=await q(pc,'#codeContent').inputValue();
  assert(manual.startsWith('FRC1|')&&manual!==scanned);
  await q(phone,'#ticket').evaluate((el,value)=>el.value=value,manual);
  assert.equal(attempts.length,7);
  await click(phone,'#join');
  await Promise.all(parties.map(p=>see(p,'#approve')));
  assert(await q(pc,'#digits').textContent()===await q(phone,'#digits').textContent());
  await click(phone,'#approve');
  await click(pc,'#approve');
  await online('IPv4');
  assert.equal(rotations,2);
  await delivered(phone,afterRestart);
  await entry(pc,afterRestart).waitFor();
  assert.equal(await entry(pc,afterRestart).count(),1);
  assert.equal((await me()).contacts.length,1);
  assert(identities.every(set=>set.size===1));
  await noFallback();
  console.log('PASS decline, permission denied, background, sealed contacts, history, pending message after reload and manual reconnect');

  stage='reject bad identity proof';
  forged=true;
  await net(offline);
  // The next Wi-Fi attempt must re-check the same profile after a break.
  await phone.locator('#restoreBar.retrying').waitFor();
  await net(wifi);
  await pc.locator('#frame-connect').waitFor({state:'detached'});
  await net(offline);
  assert.equal(rotations,2);
  assert.equal((await me()).contacts.length,1);
  await noFallback();
  console.log('PASS refused invalid proof after reconnect, no outside signalling or WebRTC fallback');
 }catch(e){
  console.error('FAILED at',stage);
  if(meeting)console.error({counts:meeting.counts,confirmed:meeting.confirmed,stopped:meeting.stopped});
  for(const p of browser.contexts().flatMap(c=>c.pages())){
   console.error(await p.evaluate(()=>({
    meet:window.meetState,
    mesh:['title','setupNote','busyText'].map(id=>document.querySelector('#frame-connect')?.shadowRoot.getElementById(id)?.textContent),
    phone:['homeError','localNotice','peerPresence','restoreHint'].map(id=>document.getElementById(id)?.textContent),
    desktop:document.querySelector('#frameLumo')?.shadowRoot.querySelector('dialog[open] h2')?.textContent
   })).catch(()=>null));
  }
  throw e;
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
