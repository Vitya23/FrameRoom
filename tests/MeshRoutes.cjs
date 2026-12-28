'use strict';
const assert=require('node:assert/strict');
const routes=require('../app/stream/mesh-routes.js');
const lan={mode:'lan',family:'IPv4',kind:'lan'};
const mobile4={mode:'mobile',family:'IPv4',kind:'public'};
const mobile6={mode:'mobile',family:'IPv6',kind:'public'};
const vpn4={mode:'vpn',family:'IPv4',kind:'lan'};
const vpn6={mode:'vpn',family:'IPv6',kind:'public'};
const all=[lan,mobile6,mobile4,vpn6,vpn4];
const cellular={network:'mobile',mobileState:'ready',mobileV4:true,mobileV6:true};
const tunnel={...cellular,network:'vpn',mobileState:'vpn',vpnV6:true,vpnV4:true};
const only4={...cellular,mobileV6:false};
const select=(network,last=null)=>routes.plan(network,all,last).available;
assert.deepEqual(select({network:'wifi'}),[lan]);
assert.deepEqual(select({network:'ethernet'}),[lan]);
assert.deepEqual(select({network:'offline'}),[]);
assert.deepEqual(select(cellular),[mobile6,mobile4]);
assert.deepEqual(select(cellular,mobile4),[mobile4,mobile6]);
assert.deepEqual(select(only4,mobile6),[mobile4]);
assert.deepEqual(select({...cellular,mobileV4:false}),[mobile6]);
assert.deepEqual(select(tunnel,mobile6),[vpn6,vpn4]);
assert.deepEqual(select({...tunnel,vpnV6:false},vpn6),[vpn4]);
assert.deepEqual(select({...tunnel,vpnV4:false}),[vpn6]);
assert.deepEqual(select({...tunnel,vpnV4:false,vpnV6:false}),[]);
assert.deepEqual(select({...cellular,mobileState:'vpn'}),[]);
assert.deepEqual(select({...tunnel,mobileState:'ready'}),[]);
assert.deepEqual(routes.plan(only4,[mobile6]),{available:[],blocked:[{endpoint:mobile6,reason:'noipv6'}]});
assert.equal(routes.check(cellular,vpn6),'novpn');
assert.equal(routes.check(tunnel,mobile6),'vpn');
assert.equal(routes.check(cellular,{...mobile4,kind:'lan'}),'invalid');
assert.equal(routes.check(tunnel,{...vpn4,kind:'loopback'}),'invalid');
assert.equal(routes.check(tunnel,{...vpn6,family:'unknown'}),'invalid');
console.log('PASS  Shared preflight, family selection, no common route, VPN isolation and stale path rejection');

// Multiple addresses from the same family should not starve another native
// family. These are synthetic offers, never socket destinations.
const alt4={...mobile4,adapter:2},alt6={...mobile6,adapter:2};
const grouped=[mobile4,alt4,mobile6,alt6];
const order=(s,last)=>routes.plan(s,grouped,last).available;
assert.deepEqual(order(cellular),[mobile4,mobile6,alt4,alt6]);
assert.deepEqual(order(cellular,alt6),[alt6,mobile4,mobile6,alt4]);
assert.deepEqual(order(only4,alt4),[alt4,mobile4]);
for(const mechanism of ['cellNat64','cellClat']){
 const translated={...cellular,cellAddressV4:false,cellRouteV4:false,[mechanism]:true};
 assert.deepEqual(order(translated,alt4),[mobile6,alt6,alt4,mobile4]);
 assert.deepEqual(order({...translated,cellAddressV4:true,cellRouteV4:true},alt4),[alt4,mobile6,mobile4,alt6]);
 // Capabilities alone must never grant a route or override the VPN.
 assert.deepEqual(order({...translated,mobileV4:false}),[mobile6,alt6]);
 assert.deepEqual(order({...translated,blocked:true}),[]);
 assert.deepEqual(order({...translated,network:'vpn',mobileState:'vpn'}),[]);
 assert.deepEqual(select({...tunnel,[mechanism]:true,vpnV4:false}),[vpn6]);
}
const local6={mode:'lan',family:'IPv6',kind:'lan'};
for(const network of ['wifi','ethernet']){
 const v6={network,lanAddressV4:false,lanAddressV6:true};
 assert.deepEqual(routes.plan(v6,[lan,local6],lan).available,[local6,lan]);
 assert.deepEqual(routes.plan({...v6,lanAddressV4:true},[lan,local6],lan).available,[lan,local6]);
 assert.deepEqual(routes.plan({...v6,lanAddressV6:false},[lan,local6]).available,[lan,local6]);
 assert.deepEqual(routes.plan({...v6,mobileState:'vpn'},[lan,local6]).available,[]);
}
const alternating=routes.dialer(grouped);
for(const requested of [mobile4,mobile6,alt4,alt6])assert.equal(alternating.next(cellular).endpoint,requested);
alternating.verified(alt6);
assert.equal(alternating.next(cellular).endpoint,alt6);
assert.equal(alternating.next(cellular).endpoint,mobile4);
console.log('PASS  Dual stack alternation, previous path, native priority, translated eligibility and VPN isolation');

// The same invitation can advertise several capabilities per address.
// Addresses here are inert examples and are never passed to native networking.
const header='FRC1|'+'1'.repeat(64)+'|'+'2'.repeat(64)+'|';
const invitation=rows=>routes.invitation(header+rows);
const mixed=invitation('LV,192.168.0.1,1200;MV,2001:db8::9,1201;V,10.0.0.1,1202;MV,203.0.113.8,1203');
assert.equal(mixed.endpoints.length,7);
const wifi={network:'wifi',mobileState:'other'};
const mode=(q,state)=>routes.dialer(q.endpoints).next(state);
const local=invitation('LV,192.168.0.1,1200');
const tunnelOnly=invitation('V,10.0.0.1,1200');
assert.equal(mode(tunnelOnly,wifi).reason,'vpnonly');
assert.equal(mode(tunnelOnly,cellular).reason,'vpnonly');
assert.equal(mode(local,cellular).reason,'wrongmode');
assert.equal(mode(invitation('L,192.168.0.1,1200'),tunnel).reason,'novpnoffer');
assert.equal(mode(tunnelOnly,tunnel).endpoint.kind,'vpnOnly');
assert.equal(mode(local,{...tunnel,vpnV4:false}).reason,'vpnfamily');
assert.equal(mode(mixed,{...wifi,mobileState:'vpn'}).reason,'vpnpending');
assert.equal(mode(mixed,{...tunnel,mobileState:'other'}).reason,'vpnpending');
assert.equal(mode(mixed,{network:'other'}).reason,'unknownnet');
assert.equal(mode(mixed,{network:'offline'}).reason,'offline');
assert.equal(mode(mixed,{...cellular,mobileV6:false,mobileV4:false}).reason,'cellpending');
assert.equal(mode(invitation('MV,2001:db8::a,95'),only4).reason,'noipv6');
assert.equal(mode(invitation('M,203.0.113.2,95'),{...cellular,mobileV4:false}).reason,'noipv4');
assert.equal(mode(invitation('MV,2001:db8::a,95'),wifi).reason,'nolan');
for(const row of ['','LV,phone.local,12','V,10.0.0.2,65536','LV,10.0.0.2,0','L,10.0.0,4',
 'M,2001::db8::1,88','M,2001:db8:1,80','M,2001:db8:0:1:2:3:4:5::,80','V,999.1.2.3,999',
 'LM,10.0.0.2,2','V,10.0.0.2,1;V,10.0.0.2,1','V,10.0.0.2,1;'.repeat(5)+'V,10.0.0.3,2']){
 assert.throws(()=>invitation(row));
}
assert.throws(()=>routes.invitation(header.replace('FRC1','FRC9')+'L,10.0.0.1,2'));
const dialer=routes.dialer(mixed.endpoints);
const first=dialer.next(cellular);
assert.equal(first.endpoint.letter,'M');
assert.equal(first.endpoint.family,'IPv6');
assert.equal(dialer.delay(cellular,false),160);
const second=dialer.next(cellular);
assert.equal(second.number,2);
assert.equal(second.endpoint.family,'IPv4');
assert.equal(dialer.delay(cellular,false),800);
dialer.verified(second.endpoint);
assert.equal(dialer.next(cellular).endpoint,second.endpoint);
assert.equal(dialer.delay(tunnel,true),280);
const tunnelChoice=dialer.next(tunnel);
assert.equal(tunnelChoice.endpoint.letter,'V');
assert.equal(tunnelChoice.endpoint.kind,'public');
assert.equal(routes.ticket(mixed,tunnelChoice.endpoint).split('|')[0],'FRM3');
assert.throws(()=>routes.ticket(local,tunnelChoice.endpoint));
for(let i=0;i<12;i++)assert.equal(dialer.next(tunnel).endpoint.mode,'vpn');
assert.equal(dialer.next(wifi).endpoint.mode,'lan');
const log=routes.history();
for(let n=0;n<70;n++)log.add('binding',wifi,lan);
log.add('closed',{network:header},mixed.endpoints[0],header);
const entries=log.read();
assert.equal(entries.length,48);
assert.equal(entries.at(-1).reason,'io');
assert.equal(entries.at(-1).network,'other');
assert(!JSON.stringify(entries).includes('192.168'));
assert(!JSON.stringify(entries).includes('FRC1'));
entries[0].network='mutated';
assert.equal(log.read()[0].network,'wifi');
console.log('PASS  FRC1 validation, all route modes, per-attempt recheck, backoff and bounded anonymous diagnostics');

// A working public address, or even a dual-stack device, is not a relay.
// Relay requires two live verified links and current consent for this traffic.
const participant=()=>({trusted:true,relayUntil:{probe:100,message:100}});
const devices=new Map([0,1,2,3,4,5].map(id=>[id,participant()]));
const link=([a,b])=>({a,b,verified:true,expires:100});
const graph={now:1,traffic:'message',devices,links:[[0,1],[1,2],[2,3],[1,3],[1,4],[4,0]].map(link)};
const path=(a,b,change={})=>routes.path(a,b,{...graph,...change});
assert.deepEqual(path(0,3),[0,1,3]);
assert.equal(path(0,5),null);
assert.equal(path(0,3,{traffic:'voice'}),null);
assert.equal(path(0,3,{traffic:'other'}),null);
assert.equal(path(0,3,{now:100}),null);
assert.deepEqual(path(0,3,{links:[...graph.links,link([0,3])]}),[0,3]);
devices.get(1).relayUntil.message=1;
assert.equal(path(0,3),null);
assert.deepEqual(path(0,1),[0,1]);
assert.deepEqual(path(0,3,{traffic:'probe'}),[0,1,3]);
devices.get(1).trusted=false;
assert.equal(path(0,1),null);
assert.equal(path(0,3,{traffic:'probe'}),null);
devices.set(1,participant());
graph.links[0].verified=false;
assert.deepEqual(path(0,3),[0,4,1,3]);
graph.links.at(-1).expires=1;
assert.equal(path(0,3),null);

const edges=[[0,1],[1,2],[2,3],[3,4],[4,5],[5,0],[0,3],[1,4],[2,5]].map(link);
let pairs=0;
for(let i=0;i<6;i++)for(let j=i+1;j<6;j++){
 const active=new Map([...devices].filter(([id])=>id!==i&&id!==j));
 for(const a of active.keys())for(const b of active.keys())if(a<b){
  const chain=path(a,b,{devices:active,links:edges,traffic:'probe'});
  assert.equal(chain[0],a);assert.equal(chain.at(-1),b);
  assert.equal(chain.length,new Set(chain).size);
  assert(chain.every(id=>active.has(id)));
  for(let k=1;k<chain.length;k++)assert(edges.some(({a,b})=>
   a===chain[k-1]&&b===chain[k]||a===chain[k]&&b===chain[k-1]));
  pairs++;
 }
}
assert.equal(pairs,90);
console.log('PASS  90 paths after excluding each pair of six devices, relay consent, trust, expiry and disconnected graph');

// Windows synthetic snapshots. Include the useful tunnel but no loopback,
// host-only adapter or extra privacy address of the same public interface.
const physical={network:'ethernet',kind:'lan',family:'ipv4',lan:true,physical:true,primary:true,gateway:true,adapter:1,ip:'192.168.0.7'};
const hostV6={...physical,kind:'public',family:'ipv6',lan:false,mobile:true,vpn:true,ip:'2001:db8::20'};
const hostVPN={kind:'lan',family:'ipv4',lan:false,tunnel:true,vpn:true,adapter:4,ip:'10.10.0.7'};
const virtual={...physical,ip:'10.20.0.7',primary:false,physical:false,gateway:false,adapter:3};
const hostLAN6={...physical,family:'ipv6',ip:'fd00::1'};
const snapshot=[virtual,{...hostV6,temporary:true,ip:'2001:db8::21'},hostVPN,hostV6,physical,hostLAN6,
 {...physical,kind:'loopback',ip:'127.0.0.1'},physical];
assert.deepEqual(routes.hostOffer(snapshot),[physical,hostV6,hostVPN,hostLAN6]);
assert.deepEqual(routes.hostOffer([...snapshot].reverse()),[physical,hostV6,hostVPN,hostLAN6]);
assert.deepEqual(routes.hostOffer([virtual,{...hostVPN,vpn:false},{...hostV6,mobile:false},null]),[]);
assert.deepEqual(routes.hostOffer(undefined),[]);
const public4={...hostV6,ip:'203.0.113.7',family:'ipv4'};
const backup={...physical,adapter:2,ip:'192.168.1.6',primary:false};
assert.deepEqual(routes.hostOffer([backup,...snapshot,public4]),[physical,hostV6,public4,hostVPN,hostLAN6]);
const dedicated={...vpn4,kind:'vpnOnly'};
const d=routes.dialer([dedicated,vpn6]);
d.exclude(dedicated,'timeout');
assert.equal(d.next(tunnel).endpoint,dedicated);
d.exclude(dedicated,'vpnroute');
assert.equal(d.delay(tunnel,false),160);
assert.equal(d.next(tunnel).endpoint,vpn6);
d.exclude(vpn6,'vpnroute');
assert.equal(d.delay(tunnel,false),null);
assert.equal(d.next(tunnel).reason,'vpnroute');
assert.equal(d.delay(tunnel,true),280);
assert.equal(d.next(tunnel).endpoint,dedicated);
console.log('PASS  Automatic Windows invitation, tunnel recognition, duplicate and VM suppression, VPN denial lifetime');

// Initial and returning UDP paths are distinct capabilities. No effect on TLS.
for(const network of ['wifi','ethernet']){
 const active={network,mobileState:'other',meetInternet:true,resumeMobile:true};
 const publicOffer=[lan,mobile4,mobile6,vpn4];
 const choose=(s,again=false)=>routes.udpPlan(s,publicOffer,again).available;
 assert.deepEqual(choose(active),[mobile6,mobile4,lan]);
 assert.deepEqual(choose(active,true),[mobile4,mobile6]);
 assert.deepEqual(routes.plan(active,publicOffer).available,[lan]);
 assert.deepEqual(choose({...active,meetInternet:false}),[lan]);
 assert.deepEqual(choose({...active,resumeMobile:false},true),[]);
 for(const forbidden of [{blocked:true},{network:'offline'},{mobileState:'vpn'},{mobileState:'offline'}]){
  for(const again of [false,true])assert.deepEqual(choose({...active,...forbidden},again),[]);
 }
 assert.deepEqual(choose({...active,...tunnel}),[vpn4]);
 assert.deepEqual(choose({...active,...tunnel,vpnV4:false},true),[]);
 assert.deepEqual(choose({...active,pcDial:true,dialVpn:true},true),[vpn4]);
 assert(!choose({...active,dialVpn:true}).includes(mobile4));
 assert.deepEqual(choose({...active,...only4},true),[mobile4]);
}
console.log('PASS UDP first and repeat internet over Wi-Fi or Ethernet, no cellular impersonation, VPN and TLS isolation');
