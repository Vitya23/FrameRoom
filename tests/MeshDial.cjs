'use strict';
// Deterministic Android route changes. Run controller timers by hand, never
// create a socket or an actual profile. The native TLS bridge has its own tests.
const assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path');
const callbacks=new Map(),commands=[];
let index=0,heartbeat,now=1000;
const events={addEventListener(){},removeEventListener(){}};
const ctx=vm.createContext({...events,document:events,crypto:webcrypto,TextEncoder,TextDecoder,atob,btoa,
 Date:{now:()=>now},setTimeout(fn,ms){callbacks.set(++index,{fn,ms});return index;},
 clearTimeout(id){callbacks.delete(id);},setInterval(fn){heartbeat=fn;},clearInterval(){heartbeat=null;},
 FrameConnectUI:()=>({destroy(){}}),
 MeshAndroid:{postMessage:json=>commands.push(JSON.parse(json))}
});
ctx.window=ctx;
for(const name of ['mesh-routes','connect']){
 const code=fs.readFileSync(path.join(__dirname,'../app/stream',name+'.js'),'utf8');
 vm.runInContext(code,ctx,{filename:name+'.js'});
}
const identity={key:{type:'private',extractable:false},id:'d'.repeat(32)};
const api=ctx.FrameConnect.open({platform:'android',identity,name:'Private User'});
const send=(type,e={})=>ctx.FrameConnectEvent({type,...e});
const header='FRC1|'+'a'.repeat(64)+'|'+'b'.repeat(64)+'|';
const local='LV,192.168.0.7,5078';
const address6='MV,2001:db8::20,5079';
const mobile={network:'mobile',mobileState:'ready',mobileV4:true,mobileV6:false};
const vpn={network:'vpn',mobileState:'vpn',vpnV4:true,vpnV6:false};
const wifi={network:'wifi',mobileState:'other'};
function take(op){
 const cmd=commands.shift();
 assert.equal(cmd?.op,op);
 return cmd;
}
function tick(delay){
 assert.equal(callbacks.size,1);
 const [id,{fn,ms}]=callbacks.entries().next().value;
 assert.equal(ms,delay);
 callbacks.delete(id);now+=ms;fn();
}
function join(prefix){
 const {sid,ticket}=take('roomJoin');
 assert.equal(ticket.split('|')[0],prefix);
 assert.equal(commands.length,0);
 return sid;
}
function stopped(){
 assert.equal(commands.length,0);
 assert.equal(callbacks.size,0);
}
take('roomInit');
send('init',mobile);
api.scan();take('roomScan');
send('scan',{ticket:header+local});
assert.equal(api.diagnostics().at(-1).reason,'wrongmode');
assert.match(api.report().text,/wrongmode/);
assert.equal(api.state().waitingNetwork,true);
assert.match(api.state().error,/локальный/);
stopped();
// A Wi-Fi route appears without a new QR. Interrupted callbacks from the
// previous network must not start another attempt or send a packet.
send('network',wifi);tick(280);
const old=join('FRM1');
send('network',{...wifi,mobileState:'vpn'});
assert.equal(take('roomClose').sid,old);
tick(280);
assert.equal(api.diagnostics().at(-1).reason,'vpnpending');
send('progress',{sid:old,stage:'tcp'});send('open',{sid:old});
stopped();
send('network',vpn);tick(280);
let sid=join('FRM3');
send('progress',{sid,stage:'tcp'});
send('closed',{sid,reason:'refused'});
assert.equal(api.diagnostics().at(-1).reason,'refused');
assert.match(api.state().error,/отклонено/);
assert.equal(take('roomClose').sid,sid);
tick(800);
sid=join('FRM3');
send('progress',{sid,stage:'tcp'});
send('progress',{sid,stage:'tls'});
send('closed',{sid,reason:'timeout'});
assert.equal(take('roomClose').sid,sid);
assert.match(api.state().error,/TLS/);
assert.equal(api.diagnostics().at(-1).reason,'timeout');
assert.match(api.report().note,/ответ по TCP.*TLS/);
tick(1600);
sid=join('FRM3');
send('closed',{sid,reason:'vpnroute'});
assert.equal(take('roomClose').sid,sid);
assert.equal(api.diagnostics().at(-1).reason,'vpnroute');
send('network',{network:'offline',mobileState:'offline'});
tick(280);
stopped();
assert.equal(api.diagnostics().at(-1).reason,'offline');
const trace=JSON.stringify(api.diagnostics());
for(const secret of [identity.id,old,sid,'5078','192.168','Private User','FRC1','FRM3','a'.repeat(64),'b'.repeat(64)]){
 assert(!trace.includes(secret));
}
api.reset();take('roomInit');
assert.equal(api.diagnostics().length,0);
send('init',mobile);
api.join(header+local+';'+address6);
assert.equal(api.diagnostics().at(-1).reason,'noipv6');
assert.match(api.report().text,/Маршруты IP · IPv4/);
assert.match(api.report().text,/Публичный адрес ПК · IPv6/);
assert(!api.report().text.includes('2001:db8'));
stopped();
send('network',{...mobile,mobileV6:true});tick(280);
sid=join('FRM2');
send('progress',{sid,stage:'tcp'});
send('progress',{sid,stage:'tls'});
send('closed',{sid,reason:'pin'});
assert.equal(take('roomClose').sid,sid);
assert.equal(api.state().phase,'closed');
assert.match(api.state().error,/сертификат/i);
send('network',wifi);
stopped();
api.reset();take('roomInit');
send('init',mobile);
api.join(header+local);
now+=121000;
heartbeat();
assert.equal(api.state().phase,'closed');
assert.match(api.state().error,/истекло.*локальный/);
assert.match(api.report().text,/wrongmode/);
send('network',wifi);stopped();
api.reset();take('roomInit');
send('init',vpn);
api.join(header+'L,192.168.0.7,5078');
assert.equal(api.diagnostics().at(-1).reason,'novpnoffer');
stopped();
api.reset();take('roomInit');
send('init',vpn);
api.join(header+local);
sid=join('FRM3');
send('open',{sid,cellularBound:true});
assert.equal(take('roomClose').sid,sid);
assert.equal(api.diagnostics().at(-1).reason,'unbound');
assert.equal(api.state().phase,'closed');
stopped();
api.reset();take('roomInit');
send('init',{...mobile,mobileV6:true});
api.join(header+local+';'+address6);
sid=join('FRM2');
send('open',{sid});
assert.equal(take('roomClose').sid,sid);
assert.equal(api.diagnostics().at(-1).reason,'unbound');
stopped();
api.reset();take('roomInit');
send('init',{...mobile,mobileV6:true});
api.join(header+local+';'+address6);
sid=join('FRM2');
send('progress',{sid,stage:'tcp'});
send('closed',{sid,reason:'timeout'});
assert.equal(take('roomClose').sid,sid);
now+=121000;
heartbeat();
assert.match(api.report().note,/истекло.*Нет ответа по TCP/);
assert.match(api.report().text,/IPv6 · Ожидание TCP · timeout/);
for(const value of [identity.id,sid,'5078','192.168','2001:db8','Private User','FRC1','FRM2','a'.repeat(64),'b'.repeat(64)])assert(!api.report().text.includes(value));
// User report from stage 2. A v4-only VPN rejects the local address,
// and no public v4 exists. Never keep re-dialling after a route rejection.
api.reset();take('roomInit');
send('init',vpn);
api.join(header+local+';'+address6);
sid=join('FRM3');
send('closed',{sid,reason:'vpnroute',routeIssue:'excluded'});
assert.equal(take('roomClose').sid,sid);
stopped();
assert.equal(api.state().waitingNetwork,true);
assert.match(api.report().text,/Проверка VPN · excluded/);
assert.match(api.report().note,/только IPv4.*только IPv6/);
assert.match(api.state().error,/исключение/);
for(let i=0;i<18;i++){now+=1000;heartbeat();stopped();}
send('network',vpn);tick(280); // changed VPN table, same families
sid=join('FRM3');
send('closed',{sid,reason:'vpnroute',routeIssue:'192.168.0.7'});
assert.equal(take('roomClose').sid,sid);
assert.match(api.report().text,/Проверка VPN · unknown/);
assert(!api.report().text.includes('192.168.0.7'));
assert(!JSON.stringify(api.diagnostics()).includes('192.168.0.7'));
stopped();
send('network',wifi);tick(280);
sid=join('FRM1');
send('closed',{sid,reason:'pin'});take('roomClose');stopped();
api.reset();take('roomInit');
send('init',vpn);
api.join(header+local+';'+address6+';V,10.10.0.7,5080');
const firstVpn=take('roomJoin');
assert.match(firstVpn.ticket,/^FRM3\|10\.10\.0\.7\|/);
send('closed',{sid:firstVpn.sid,reason:'vpnroute',routeIssue:'self'});
assert.equal(take('roomClose').sid,firstVpn.sid);
tick(160);
const secondVpn=take('roomJoin');
assert.match(secondVpn.ticket,/^FRM3\|192\.168\.0\.7\|/);
send('closed',{sid:secondVpn.sid,reason:'vpnroute',routeIssue:'nomatch'});
assert.equal(take('roomClose').sid,secondVpn.sid);
assert.match(api.report().text,/Туннель ПК.*vpnroute\nПроверка VPN · self/);
assert.match(api.report().text,/Проверка VPN · nomatch/);
stopped();
send('network',{...mobile,mobileV6:true});tick(280);
sid=join('FRM2');
send('closed',{sid,reason:'pin'});take('roomClose');stopped();
now+=1000;
api.reset();take('roomInit');
send('init',vpn);api.join(header+local);
sid=join('FRM3');
send('closed',{sid,reason:'vpnroute',routeIssue:'self'});take('roomClose');stopped();
now+=121000;heartbeat();stopped();
assert.match(api.report().note,/истекло.*совпадает/);
assert(!api.report().note.includes('повторим'));
console.log('PASS  VPN exclusion, IPv4-only vs public IPv6, tunnel priority, no retry loop, privacy, route changes and expiry');
// 0.3.3: blocks are specific to the current default network. Two phones
// with different network policies never try an out-of-tunnel destination.
const resetTo=(net,rows)=>{
 api.reset();take('roomInit');send('init',net);api.join(header+rows);
};
const detail4={...mobile,cellAddressV4:true,cellAddressV6:false,cellRouteV4:true,cellRouteV6:false};
const detail6={...detail4,cellAddressV6:true,cellRouteV6:true,mobileV6:true};
resetTo(detail4,local+';'+address6);
stopped();
assert.match(api.report().note,/нет подходящего адреса IPv6/);
assert.match(api.report().text,/Адреса телефона · IPv4\nМаршруты оператора · IPv4/);
send('network',{...detail4,cellAddressV6:true});tick(280);stopped();
assert.match(api.report().note,/не видит маршрута IPv6/);
send('network',{...detail6,blocked:true});tick(280);stopped();
assert.match(api.report().note,/снятия ограничения/);
send('network',detail6);tick(280);sid=join('FRM2');
send('closed',{sid,reason:'cellroute',routeIssue:'excluded'});
take('roomClose');stopped();
assert.match(api.report().text,/Проверка мобильной сети · excluded/);
assert.match(api.report().note,/исключает/);
send('network',detail6);tick(280);sid=join('FRM2');
send('closed',{sid,reason:'cellbind'});take('roomClose');tick(800);sid=join('FRM2');
send('closed',{sid,reason:'cellbind'});take('roomClose');stopped();
assert.match(api.report().note,/привязать/);
send('network',detail6);tick(280);sid=join('FRM2');
send('progress',{sid,stage:'tcp'});send('closed',{sid,reason:'denied'});take('roomClose');stopped();
assert.match(api.report().text,/Ожидание TCP · denied/);
send('network',vpn);tick(280);sid=join('FRM3');
send('closed',{sid,reason:'vpnroute',routeIssue:'unknown'});take('roomClose');tick(800);sid=join('FRM3');
send('closed',{sid,reason:'vpnroute',routeIssue:'unknown'});take('roomClose');stopped();
assert.match(api.report().text,/За этот сеанс\nМобильная сеть · IPv6 · denied\nVPN · IPv4 · vpnroute · unknown/);
send('network',{...vpn,blocked:true});tick(280);stopped();
send('network',vpn);tick(280);sid=join('FRM3');
send('closed',{sid,reason:'vpnroute',routeIssue:'excluded'});take('roomClose');stopped();
now+=121000;heartbeat();stopped();
const snapshot=api.report().text;
send('network',wifi);stopped();
assert.equal(api.report().text,snapshot);
assert(!snapshot.includes('192.168'));
resetTo({...vpn,blocked:true},local+';'+address6);stopped();
assert(!api.report().text.includes('Маршруты оператора'));
assert(!api.report().text.includes('За этот сеанс'));
console.log('PASS  blocked network wakeup, source vs route, mobile exact path, transient VPN retry, private report per session');
// Reproduce the four offers on the physical pair using synthetic addresses.
// Both IPv4 destinations have a more specific VPN exclusion. Neither IPv6
// destination is usable inside this tunnel, even when Wi-Fi has working IPv6.
const fourOffers=[local,address6,'V,10.10.0.7,5080','LV,fd00::70,5081'].join(';');
resetTo(detail6,fourOffers);
sid=join('FRM2');
send('progress',{sid,stage:'tcp'});send('closed',{sid,reason:'timeout'});
assert.equal(take('roomClose').sid,sid);
assert.match(api.report().note,/Нет ответа по TCP/);
send('network',vpn);tick(280);
for(const dst of ['10.10.0.7','192.168.0.7']){
 const request=take('roomJoin');
 assert.deepEqual(request.ticket.split('|').slice(0,2),['FRM3',dst]);
 send('closed',{sid:request.sid,reason:'vpnroute',routeIssue:'excluded'});
 assert.equal(take('roomClose').sid,request.sid);
 if(dst==='10.10.0.7')tick(160);
}
stopped();
const report=api.report();
assert.equal(report.summary.length,4);
assert.equal(report.summary.filter(r=>r.family==='IPv4'&&r.detail==='исключение или запрет').length,2);
assert.equal(report.summary.filter(r=>r.family==='IPv6'&&r.detail==='нет маршрута IPv6').length,2);
assert.match(report.note,/IPv4 у ПК есть.*только IPv6/);
for(const secret of ['192.168.0.7','10.10.0.7','2001:db8','fd00::70',header])assert(!report.text.includes(secret));
now+=3000;heartbeat();stopped();
send('network',wifi);tick(280);
sid=join('FRM1');
send('closed',{sid,reason:'pin'});take('roomClose');stopped();
console.log('PASS  dual-stack cellular timeout, two VPN exclusions and two unavailable IPv6 routes, automatic Wi-Fi retry');
// Only Android may announce a translated path. The QR, ticket and authenticated
// hello still refer to the original IPv4 endpoint advertised by Windows.
const address4='MV,203.0.113.77,5100';
ctx.frameRoomMeshOnly=true;
for(const [flag,translation,display] of [['cellNat64','nat64','NAT64'],['cellClat','clat','464XLAT']]){
 const network={...detail6,cellAddressV4:false,cellRouteV4:false,[flag]:true};
 resetTo(network,address4+';'+address6);
 const direct=take('roomJoin');
 assert.match(direct.ticket,/^FRM2\|2001:db8::20\|/);
 send('progress',{sid:direct.sid,stage:'tcp',translation});
 assert(!api.diagnostics().at(-1).translation);
 assert.match(api.report().text,/Адреса телефона · IPv6\nМаршруты оператора · IPv6/);
 assert(api.report().text.includes('Возможная трансляция · '+display));
 assert(!api.report().text.includes('нет адреса IPv4'));
 assert(!api.report().text.includes('→'));
 send('closed',{sid:direct.sid,reason:'timeout'});take('roomClose');tick(160);
 const fallback=take('roomJoin');
 assert.match(fallback.ticket,/^FRM2\|203\.0\.113\.77\|5100\|/);
 const sid=fallback.sid;
 send('progress',{sid:direct.sid,stage:'tls',translation});
 send('progress',{sid,stage:'tcp',translation:'64:ff9b::abcd'});
 assert(!api.diagnostics().at(-1).translation);
 send('progress',{sid,stage:'tls',translation});
 send('progress',{sid,stage:'admission'});
 const showing=api.report();
 const row=showing.summary.find(r=>r.family==='IPv4');
 assert(row.detail.includes(display)&&row.detail.includes('Проверка приглашения'));
 assert(showing.text.includes('→ IPv4 ('+display+')'));
 assert.equal(api.diagnostics().at(-1).translation,translation);
 api.usbStatus(true);
 const usb=take('roomUsb');
 assert.equal(usb[flag],true);
 assert.equal(usb.events.at(-1).translation,translation);
 for(const key of [sid,header,'203.0.113','2001:db8','64:ff9b','5100']){
  assert(!showing.text.includes(key));
  assert(!JSON.stringify(usb).includes(key));
 }
 send('open',{sid,cellularBound:true,translation});
 const hello=JSON.parse(Buffer.from(take('roomSend').data,'base64url'));
 assert.equal(hello.family,'IPv4');
 assert.equal(hello.mode,'M');
 assert(!('translation' in hello));
 send('closed',{sid,reason:'pin'});take('roomClose');stopped();
 assert.equal(api.diagnostics().at(-1).translation,translation);
}
// An IPv4 conversion mechanism must never survive the network change or be
// inferred from the invitation. The new VPN attempt is always FRM3.
resetTo({...detail6,cellAddressV4:false,cellRouteV4:false,cellNat64:true},address4);
sid=join('FRM2');
send('progress',{sid,stage:'tcp',translation:'nat64'});
send('network',vpn);
assert.equal(take('roomClose').sid,sid);tick(280);
const nextVpn=join('FRM3');
send('progress',{sid,stage:'tls',translation:'nat64'});
send('progress',{sid:nextVpn,stage:'tcp',translation:'clat'});
assert(!api.diagnostics().at(-1).translation);
assert(!api.report().summary[0].detail.includes('→'));
api.usbStatus(true);
const usbVpn=take('roomUsb');
assert(!('cellNat64' in usbVpn)&&!('cellClat' in usbVpn));
send('closed',{sid:nextVpn,reason:'vpnroute',routeIssue:'excluded'});
take('roomClose');stopped();
console.log('PASS  NAT64 and 464XLAT path reporting, original ticket and hello, USB privacy and transition to VPN');
// The VPN can remain the default network (same family and handle) after
// Wi-Fi hands over to cellular. Never leave the remote dials asleep.
const splitWifi={...vpn,lanWithVpn:true,lanAvailable:true,vpnTransport:'wifi'};
const splitCell={...splitWifi,lanAvailable:false,vpnTransport:'mobile'};
const remoteRows='V,10.10.0.7,5001;'+local+';'+address4;
resetTo(splitWifi,remoteRows);
const remoteStart=take('roomJoin');
assert(remoteStart.ticket.startsWith('FRM3|203.0.113.'));
assert.equal(remoteStart.allowLan,undefined);
send('network',splitCell);
assert.equal(take('roomClose').sid,remoteStart.sid);tick(280);
const remoteNext=take('roomJoin');
assert(remoteNext.ticket.startsWith('FRM3|203.0.113.'));
assert.notEqual(remoteNext.sid,remoteStart.sid);
assert.match(api.report().text,/VPN через мобильную сеть/);
send('closed',{sid:remoteStart.sid,reason:'pin'});
send('closed',{sid:remoteNext.sid,reason:'vpnroute',routeIssue:'excluded'});take('roomClose');tick(160);
for(const idx of [1,2]){
 const r=take('roomJoin');
 assert(r.ticket.startsWith('FRM3|'));
 send('closed',{sid:r.sid,reason:'vpnroute',routeIssue:'excluded'});take('roomClose');
 if(idx===1)tick(160);
}
stopped();
api.usbStatus(true);
const projected=take('roomUsb');
assert.equal(projected.via,'mobile');
assert(projected.events.filter(r=>r.reason==='vpnroute').every(r=>r.issue==='excluded'));
assert.equal(projected.events.at(-1).issue,'excluded');
assert.equal(projected.allowLan,false);
send('network',splitWifi);tick(280);sid=join('FRM3');
send('closed',{sid,reason:'pin'});take('roomClose');
api.reset();take('roomInit');send('init',splitWifi);
assert(api.setAllowLan(true));
api.join(header+local);
const localAttempt=take('roomJoin');
assert(localAttempt.ticket.startsWith('FRM1|'));
assert.equal(localAttempt.allowLan,true);
assert(!api.setAllowLan(false));
send('closed',{sid:localAttempt.sid,reason:'lanroute',routeIssue:'nomatch'});take('roomClose');tick(160);
sid=join('FRM3');send('closed',{sid,reason:'vpnroute',routeIssue:'excluded'});take('roomClose');stopped();
assert.match(api.report().text,/Проверка локальной сети · nomatch/);
assert.match(api.report().text,/Напрямую · Локальная сеть ПК/);
send('network',splitCell);tick(280);
sid=join('FRM3');send('closed',{sid,reason:'pin'});take('roomClose');stopped();
console.log('PASS  VPN Wi-Fi to cellular re-evaluation, public priority, exact exclusion, optional LAN and native denials');
api.close();stopped();
console.log('PASS  QR, LAN-only on 4G, route changes, blocked VPN bypass, stale events, timeout stage, pin failure, expiry and privacy');
