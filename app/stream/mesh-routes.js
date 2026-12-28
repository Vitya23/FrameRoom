// Shared policy for the app and the lab. Pure JS, no sockets, storage or UI.
// A permitted candidate still needs native binding, TLS and peer verification.
const FrameMeshRoutes=(()=>{
 'use strict';
 const modes={L:'lan',M:'mobile',V:'vpn'};
 const prefix={L:'FRM1',M:'FRM2',V:'FRM3'};
 const families=['IPv4','IPv6'];
 const networks=['wifi','ethernet','mobile','vpn','offline'];
 const isVpn=s=>s.network==='vpn'||s.mobileState==='vpn';
 const isLan=s=>s.network==='wifi'||s.network==='ethernet';
 const offline=s=>s.network==='offline'||s.mobileState==='offline';

 // Compute a bounded, stable offer before creating any listeners. Ignore the
 // loopback test entry and adapters with neither a physical link nor a usable
 // route (for example host-only VMs). A native bind still revalidates each IP.
 function hostOffer(addresses){
  const input=Array.isArray(addresses)?addresses:[];
  const pool=input.filter(a=>a&&typeof a.ip==='string'&&a.ip&&
   ['ipv4','ipv6'].includes(a.family)&&['lan','public'].includes(a.kind)&&
   (a.tunnel?a.vpn===true:a.kind==='public'?a.mobile===true:
    a.lan!==false&&(a.physical||a.primary||a.preferred||a.gateway||
     (a.physical===undefined&&['wifi','ethernet'].includes(a.network)))));
  const rank=a=>(a.primary?32:0)+(a.preferred?16:0)+(a.physical?8:0)+(a.gateway?4:0)+(a.temporary?0:2);
  pool.sort((a,b)=>rank(b)-rank(a));
  const chosen=[],used=new Set();
  function take(eligible){
   if(chosen.length===5)return;
   const row=pool.find(a=>!used.has(a.ip)&&eligible(a));
   if(row){chosen.push(row);used.add(row.ip);}
  }
  const local=a=>a.kind==='lan'&&!a.tunnel;
  const mobile=a=>a.mobile===true&&a.kind==='public'&&!a.tunnel;
  const tunnel=a=>a.tunnel&&a.vpn;
  // Reserve one slot per class before considering a second adapter. Prefer
  // distinct families and avoid temporary duplicates of the same public IP.
  take(a=>local(a)&&a.family==='ipv4');
  take(a=>mobile(a)&&a.family==='ipv6');
  take(a=>mobile(a)&&a.family==='ipv4');
  take(a=>tunnel(a)&&a.family==='ipv4');
  take(a=>local(a)&&a.family==='ipv6');
  take(a=>tunnel(a)&&a.family==='ipv6');
  const distinct=a=>!chosen.some(c=>c.adapter===a.adapter&&c.family===a.family&&
    c.kind===a.kind&&!!c.tunnel===!!a.tunnel);
  for(const route of [local,mobile,tunnel])take(a=>route(a)&&distinct(a));
  return chosen;
 }

 // FRC1 contains up to five numeric destinations. Do not resolve hostnames.
 // Native Ticket checks address ranges, broadcasts and active routes again.
 function invitation(value){
  const invalid=()=>{throw Error('Invalid FrameRoom invitation');};
  if(typeof value!=='string'||value.length>400)invalid();
  const parts=value.split('|'),[tag,pin,token,list]=parts;
  if(tag!=='FRC1'||parts.length!==4||!/^[0-9a-f]{64}$/.test(pin)||!/^[0-9a-f]{64}$/.test(token))invalid();
  const rows=list.split(';'),endpoints=[],seen=new Set();
  if(rows.length>5)invalid();
  for(const row of rows){
   const fields=row.split(','),[flags,ip,port]=fields;
   if(fields.length!==3||!/^(LV?|MV?|V)$/.test(flags)||!/^[1-9][0-9]{0,4}$/.test(port)||+port>65535)invalid();
   const v6=ip.includes(':');
   if(v6){
    if(!/^[a-fA-F0-9:]{3,39}$/.test(ip))invalid();
    const groups=ip.split('::');
    const words=groups.flatMap(group=>group?group.split(':'):[]);
    if(groups.length>2||words.some(w=>!/^[a-fA-F0-9]{1,4}$/.test(w))||
       (groups.length===2?words.length>=8:words.length!==8))invalid();
   }else{
    const octets=ip.split('.');
    if(octets.length!==4||octets.some(n=>!/^(0|[1-9][0-9]{0,2})$/.test(n)||+n>255))invalid();
   }
   // A V-only entry advertises no LAN or cellular capability, even if its
   // literal looks private. Mode flags are capabilities, never a guess by IP.
   const kind=flags==='V'?'vpnOnly':flags.startsWith('M')?'public':'lan';
   for(const letter of flags){
    const key=[letter,ip,port].join('|');
    if(seen.has(key))invalid();
    seen.add(key);
    endpoints.push({letter,ip,port,kind,mode:modes[letter],family:v6?'IPv6':'IPv4'});
   }
  }
  return {pin,token,endpoints};
 }
 function ticket(qr,endpoint){
  if(!qr.endpoints.includes(endpoint)||!Object.hasOwn(prefix,endpoint.letter))throw Error('Unknown path');
  return [prefix[endpoint.letter],endpoint.ip,endpoint.port,qr.pin,qr.token].join('|');
 }
 function check(state,endpoint){
  if(!endpoint)return 'invalid';
  const {family,kind,mode}=endpoint;
  if(!families.includes(family)||!['lan','public','vpnOnly'].includes(kind))return 'invalid';
  if(mode!=='vpn'&&!(mode==='lan'&&kind==='lan')&&!(mode==='mobile'&&kind==='public'))return 'invalid';
  const ipv6=family==='IPv6';
  if(offline(state))return 'offline';
  if(state.blocked===true)return 'blocked';
  // The Windows bridge verifies the effective route and interface again
  // before sending. M describes the remote mobile listener in this direction.
  // Only an L address can use the optional direct path. A native check
  // must still confirm the local prefix and OS policy for this exact peer.
  if(mode==='lan'&&state.allowLan===true&&state.lanWithVpn===true&&
     (state.pcDial===true?state.dialVpn===true:state.network==='vpn'&&state.mobileState==='vpn'&&state.vpnTransport!=='mobile'))return '';
  if(state.pcDial===true){
   if(state.dialVpn===true)return mode==='vpn'?'':'vpn';
   return mode==='vpn'?'novpn':'';
  }
  if(mode==='vpn'){
   if(state.network!=='vpn'||state.mobileState!=='vpn')return 'novpn';
   if((ipv6?state.vpnV6:state.vpnV4)!==true)return 'vpnfamily';
   return '';
  }
  if(isVpn(state))return 'vpn';
  if(mode==='mobile'){
   if(state.network!=='mobile'||state.mobileState!=='ready')return 'cellular';
   if(ipv6&&state.mobileV6!==true)return 'noipv6';
   if(!ipv6&&state.mobileV4!==true)return 'noipv4';
   return '';
  }
  if(!isLan(state))return state.network==='mobile'?'wrongmode':'unknownnet';
  return '';
 }
 // UDP can reach the Internet over Android Wi-Fi/Ethernet as well as
 // cellular. A network-specific native capability is required. Never
 // replace the actual network with a synthetic cellular state: doing so
 // loses VPN exclusions, blocked state and address family information.
 function udpPlan(state,endpoints,resume=false){
  const internet=!state.pcDial&&!isVpn(state)&&!state.dialVpn&&isLan(state)&&
   !offline(state)&&!state.blocked&&(resume?state.resumeMobile:state.meetInternet)===true;
  return plan(state,endpoints,null,{internet,resume});
 }
 function plan(state,endpoints,lastWorking=null,udp=null){
  const available=[],blocked=[];
  for(const endpoint of endpoints){
   let reason=check(state,endpoint);
   if(udp?.internet&&reason==='cellular'&&endpoint.mode==='mobile'&&endpoint.kind==='public')reason='';
   if(udp?.resume&&endpoint.mode==='lan')reason='wrongmode';
   if(reason)blocked.push({endpoint,reason});
   else available.push(endpoint);
  }
  // Re-use a verified path within its tier. An IPv4 destination via NAT64
  // or CLAT is still an IPv4 ticket. Prefer native paths when available.
  const translated=state.network==='mobile'&&(state.cellNat64===true||state.cellClat===true)&&
   !(state.cellAddressV4===true&&state.cellRouteV4===true);
  // On Wi-Fi/Ethernet a partial snapshot only changes priority. Never
  // discard a routed LAN because an address has not appeared in a callback.
  const singleLan=isLan(state)&&state.lanAddressV4!==state.lanAddressV6?
   state.lanAddressV4===true?'IPv4':state.lanAddressV6===true?'IPv6':'':'';
  const remoteVpn=state.dialVpn===true||state.network==='vpn'&&typeof state.vpnTransport==='string';
  const priority=e=>(translated&&e.family==='IPv4'||singleLan&&e.family!==singleLan?5:0)+
   (e===lastWorking?-2:e.mode==='lan'&&(isVpn(state)||state.dialVpn)?-1:
    remoteVpn&&e.mode==='vpn'&&e.kind==='public'?0:e.mode==='vpn'&&e.kind==='lan'?2:1);
  available.sort((a,b)=>priority(a)-priority(b));
  // Sequential dials only. Try the other native family before spending a
  // second timeout in the same family. Leave VPN priority and exclusions intact.
  if(!isVpn(state)&&!state.dialVpn&&!translated&&!singleLan){
   for(let i=1;i<available.length;i++){
    const next=available.findIndex((e,j)=>j>=i&&e.family!==available[i-1].family);
    if(next<0)break;
    if(next>i)available.splice(i,0,available.splice(next,1)[0]);
   }
  }
  if(udp){
   // Prefer the public path when both peers are on Wi-Fi in different homes.
   available.sort((a,b)=>Number(a.mode==='lan')-Number(b.mode==='lan'));
  }
  return {available,blocked};
 }
 function noRoute(state,endpoints){
  if(offline(state))return 'offline';
  if(state.blocked===true)return 'blocked';
  if(!endpoints.length)return 'invalid';
  const offers=mode=>endpoints.some(e=>e.mode===mode);
  if(state.pcDial===true)return state.dialVpn?'vpnroute':'novpn';
  if(isVpn(state)){
   if(state.network!=='vpn'||state.mobileState!=='vpn')return 'vpnpending';
   return offers('vpn')?'vpnfamily':'novpnoffer';
  }
  if(!isLan(state)&&state.network!=='mobile')return 'unknownnet';
  if(endpoints.every(e=>e.kind==='vpnOnly'))return 'vpnonly';
  if(state.network==='mobile'){
   if(!offers('mobile'))return endpoints.every(e=>e.kind==='lan')?'wrongmode':'nomobile';
   if(state.mobileState!=='ready'||(state.mobileV4!==true&&state.mobileV6!==true))return 'cellpending';
   return state.mobileV4===true?'noipv6':'noipv4';
  }
  return 'nolan';
 }
 // The invitation is scoped to this session. Never reuse addresses across
 // identities. Re-run policy before every dial, including after a timeout.
 const routeIssues=new Set(['nosource','self','nomatch','excluded','ambiguous','interface','unknown']);
 function dialer(endpoints){
  const tried=new Set(),denied=new Map(),uncertain=new Set();
  let last=null,round=0;
  function reset(){tried.clear();denied.clear();uncertain.clear();round=0;}
  function exclude(endpoint,reason,issue=''){
   if(!endpoint||!endpoints.includes(endpoint))return;
   const general=reason==='blocked'||reason==='denied';
   const local=endpoint.mode==='lan'&&reason==='lanroute';
   const vpn=endpoint.mode==='vpn'&&['vpnroute','vpnbind'].includes(reason);
   const cell=endpoint.mode==='mobile'&&['cellroute','cellbind'].includes(reason);
   if(!general&&!local&&!vpn&&!cell)return;
   // A changing Android snapshot or a transient bind failure can recover
   // before another callback. Recheck once, never relax the native policy.
   if(!general&&(issue==='unknown'||reason.endsWith('bind'))&&!uncertain.has(endpoint)){
    uncertain.add(endpoint);
    return;
   }
   denied.set(endpoint,{reason,...(local||reason==='vpnroute'||reason==='cellroute'?{issue:routeIssues.has(issue)?issue:'unknown'}:{})});
   tried.delete(endpoint);
  }
  function eligible(state){
   const result=plan(state,endpoints,last);
   result.available=result.available.filter(e=>{
    if(!denied.has(e))return true;
    result.blocked.push({endpoint:e,...denied.get(e)});
    return false;
   });
   return result;
  }
  function next(state){
   const {available,blocked}=eligible(state);
   if(!available.length){
    const rejected=blocked.filter(b=>denied.get(b.endpoint)?.reason===b.reason).at(-1);
    return {blocked,reason:rejected?.reason||noRoute(state,endpoints),...(rejected?.issue?{issue:rejected.issue}:{})};
   }
   let candidate=available.find(e=>!tried.has(e));
   if(!candidate){tried.clear();candidate=available[0];}
   tried.add(candidate);
   return {endpoint:candidate,number:tried.size,total:available.length,blocked};
  }
  // null means the current network cannot carry this invitation. The native
  // network callback (including a changed VPN route table) wakes us up.
  function delay(state,changed){
   if(changed){reset();return 280;}
   const {available}=eligible(state);
   if(!available.length)return null;
   if(available.some(e=>!tried.has(e)))return 160;
   return Math.min(15000,800*2**Math.min(5,round++));
  }
  function verified(endpoint){
   if(!endpoints.includes(endpoint))throw Error('Unknown path');
   last=endpoint;tried.clear();uncertain.delete(endpoint);round=0;
  }
  return {next,delay,verified,exclude,reset};
 }

 // An in-memory, bounded transcript of route decisions. Copy only enumerated
 // codes and counts, never the raw bridge event, network label or invitation.
 const stages=['selection','binding','tcp','tls','admission','incoming','failed','identity','confirm','online','closed'];
 const causes=new Set(['offline','vpn','novpn','vpnfamily','vpnroute','lanroute','vpnbind','vpnchanged','changed',
  'blocked','denied','cellbind','cellroute','noipv6','noipv4','cellular','cellpending','unknownnet','vpnpending','vpnonly','novpnoffer','nolan','nomobile',
  'wrongmode','invalid','pin','expired','identity','rejected','nopeer','timeout','refused','unreachable',
  'handshake','bind','version','busy','listen','closed','io','storage','unbound']);
 function history(){
  const events=[],results=new Map(),paths=new Map();
  let number=0;

  function add(stage,state,endpoint,reason='',issue='',translation=''){
   if(!stages.includes(stage))return;
   if(stage==='binding'||stage==='incoming')number++;
   const mode=endpoint?.mode,family=endpoint?.family;
   const entry={attempt:stage==='selection'?0:number,stage,
    network:networks.includes(state?.network)?state.network:'other',
    mode:['lan','mobile','vpn'].includes(mode)?mode:'',
    family:families.includes(family)?family:'',
    ...(mode==='vpn'&&endpoint?.kind==='vpnOnly'?{tunnel:true}:{}),
    ...(state?.network==='mobile'&&mode==='mobile'&&family==='IPv4'&&
     (translation==='nat64'||translation==='clat')?{translation}:{}),
    ...((reason==='vpnroute'||reason==='cellroute'||reason==='lanroute')&&(stage!=='selection'||issue)?{issue:routeIssues.has(issue)?issue:'unknown'}:{}),
    reason:!reason?'':causes.has(reason)?reason:'io'};
   events.push(entry);
   if(events.length>48)events.shift();
   // Keep one result per transport, even after 48 short-lived events. This
   // stays separate from the current route table and is never sent to a peer.
   if(!networks.includes(entry.network)||entry.network==='offline')return;
   if(stage==='online'||stage==='selection'&&!endpoint||stage==='closed'&&endpoint&&
      !['expired','changed','vpnchanged','closed','offline'].includes(entry.reason)){
    const prior=results.get(entry.network);
    if(stage!=='selection'||prior?.reason!==entry.reason||!prior?.family)results.set(entry.network,entry);
   }
   if(endpoint&&stage!=='selection'&&entry.mode&&entry.family){
    const kind=endpoint.kind==='vpnOnly'?'vpnOnly':endpoint.kind==='public'?'public':'lan';
    paths.set([kind,entry.family,entry.mode].join('/'),entry);
   }
  }
  const copy=iter=>Array.from(iter,e=>({...e}));
  return {add,read:()=>copy(events),results:()=>copy(results.values()),
   resetPaths:()=>paths.clear(),path:(kind,family,mode)=>{
    const entry=paths.get([kind,family,mode].join('/'));
    return entry?{...entry}:null;
   }};
 }

 // Planning only. Inputs are local snapshots of authenticated participants
 // and bidirectional links. A hint from a peer is never proof of a link.
 // This function neither forwards packets nor grants relay permission.
 function path(from,to,{devices,links,traffic,now}){
  if(!Number.isSafeInteger(now)||now<0||from===to||!['probe','message','voice'].includes(traffic))return null;
  const valid=until=>Number.isSafeInteger(until)&&until>now;
  const member=id=>devices.has(id)&&devices.get(id)?.trusted===true;
  if(!member(from)||!member(to))return null;
  const neighbors=new Map();
  function add(a,b){
   if(!neighbors.has(a))neighbors.set(a,[]);
   neighbors.get(a).push(b);
  }
  for(const {a,b,verified,expires} of links){
   if(verified!==true||!valid(expires)||!member(a)||!member(b))continue;
   add(a,b);add(b,a);
  }
  const queue=[[from]],seen=new Set([from]);
  for(let i=0;i<queue.length;i++){
   const chain=queue[i];
   for(const next of neighbors.get(chain.at(-1))||[]){
    if(seen.has(next))continue;
    if(next===to)return [...chain,next];
    if(!valid(devices.get(next).relayUntil?.[traffic]))continue;
    seen.add(next);
    queue.push([...chain,next]);
   }
  }
  return null;
 }
 return Object.freeze({check,plan,udpPlan,invitation,ticket,dialer,history,path,hostOffer});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=FrameMeshRoutes;
