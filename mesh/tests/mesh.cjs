'use strict';
// Offline exercise of the actual web client. Replace only the native bridge.
// ICE and DTLS are real, profile databases and public signalling are never used.
// Native Windows and JVM integration is covered separately by interop/.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const {chromium}=require(process.env.FR_PW||'playwright-core');
const jsQR=require('../../app/mobile/vendor/jsQR.js');
const dir=process.env.FR_MESH_WEB,out=process.env.FR_MESH_OUT;
// Same machine for the two test clients. Never print or persist this address.
const peerIp=Object.values(require('node:os').networkInterfaces()).flat().find(i=>!i.internal&&i.family==='IPv4')?.address||'127.0.0.1';
const diag=process.env.FR_MESH_TRACE==='1';
const headlessOnly=process.env.FR_MESH_CONTROLLER==='1';
const invite=(ip,mobile=false,vpn=false)=>(vpn?'FRM3|':mobile?'FRM2|':'FRM1|')+ip+'|42347|'+randomBytes(32).toString('hex')+'|'+randomBytes(32).toString('hex');
const html=()=>fs.readFileSync(path.join(dir,'index.html'),'utf8');
const failures=[],tickets=new Map();
let last,tlsOnly=false,cut=false,corruptReceipt=false;
async function run(){
 const browser=await chromium.launch({headless:true,executablePath:process.env.FR_CHROME,args:['--disable-background-networking']});
 const tunnel={type:'network',network:'vpn',mobileState:'vpn',vpnV4:true,vpnV6:true,mobileV4:false,mobileV6:false};
 async function page(phone=false,cell=false,vpn=false){
  const origin=phone?'https://appassets.androidplatform.net':'https://frameroom-mesh.invalid';
  const ctx=await browser.newContext({viewport:phone?{width:390,height:844}:{width:1180,height:800},
   hasTouch:phone,isMobile:phone,serviceWorkers:'block',permissions:[]});
  let doc=html();
  if(headlessOnly)doc=doc.replace('<script defer src="ui.js"></script>','');
  if(phone)doc=doc.replace('<script defer','<script src="/mesh-port.js"></script><script defer');
  await ctx.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.origin!==origin){failures.push('Unexpected outbound request');return route.abort();}
   if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:doc});
   if(u.pathname==='/mesh-port.js')return route.fulfill({path:path.join(__dirname,'../android/mesh-port.js')});
   if(!/^\/(?:assets\/)?[\w.-]+$/.test(u.pathname))return route.abort();
   return route.fulfill({path:path.join(dir,u.pathname)});
  });
  await ctx.routeWebSocket('**/*',ws=>{failures.push('Unexpected WebSocket');ws.close();});
  const p=await ctx.newPage(),node={p,phone,cell,vpn,joins:0,report:'',links:new Map(),lastTicket:''};
  const deliver=e=>p.evaluate(value=>window.FrameMeshEvent(value),e);
  node.deliver=deliver;
  p.on('pageerror',err=>{failures.push(err.name+' '+err.message.slice(0,100));});
  p.on('console',m=>{if(m.type()==='error')failures.push(m.text().slice(0,120));});
  p.setDefaultTimeout(15000);
  await p.exposeFunction('bridge',line=>{
   const m=JSON.parse(line),{op,sid}=m;
   function send(to,event){
    to.chain=(to.chain||Promise.resolve()).then(()=>to.deliver(event)).catch(()=>failures.push('Bridge error'));
   }
   if(op==='init')send(node,{...(vpn&&phone?tunnel:{}),type:'init',platform:phone?'android':'windows',network:phone?(vpn?'vpn':cell?'mobile':'wifi'):'ethernet',
    mobileState:phone&&vpn?'vpn':phone&&cell?'ready':'other',mobileV6:phone&&cell,mobileV4:phone&&cell,
    addresses:phone?[]:[{ip:peerIp,kind:'lan',label:'Ethernet'},{ip:'127.0.0.1',kind:'loopback',label:'Этот компьютер'},
     // UI-only fixtures with reserved documentation addresses. No real connection is made.
     ...(vpn?[{ip:'10.44.2.23',kind:'lan',family:'ipv4',label:'VPN',tunnel:true,lan:false,vpn:true},
      {ip:'2001:db8::d',kind:'public',family:'ipv6',label:'Ethernet',mobile:true,vpn:true}]:[]),
     ...(cell?[{ip:'192.0.2.48',kind:'public',family:'ipv4',label:'Ethernet',mobile:true},
      {ip:'2001:db8::fab',kind:'public',family:'ipv6',label:'Ethernet',mobile:true},
      {ip:'2001:db8:10::c',kind:'public',family:'ipv6',label:'Ethernet',mobile:false}]:[])]});
   if(op==='listen'){
    const ticket=node.lastTicket=invite(m.ip,m.mobile,m.vpn);last=ticket;
    tickets.set(ticket,{sid,node});send(node,{type:'ticket',ticket,sid});
   }
   if(op==='scan')send(node,{type:'scan',ticket:node.qr});
   if(op==='copy'){node.copied=m.text;send(node,{type:'copied',ok:true});}
   if(op==='join'){
    node.joins++;
    const other=tickets.get(m.ticket);
    if(!other)return send(node,{type:'closed',sid,reason:'timeout'});
    tickets.delete(m.ticket);
    const a={sid,node},b=other;
    node.links.set(sid,b);other.node.links.set(b.sid,a);
    const mobile=m.ticket.startsWith('FRM2|'),viaVPN=m.ticket.startsWith('FRM3|');
    if(mobile||viaVPN){
     send(b.node,{type:'incoming',sid:b.sid});send(b.node,{type:'secure',sid:b.sid});
    }
    send(b.node,{type:'open',sid:b.sid,peerIp});
    send(node,{type:'open',sid,peerIp,cellularBound:mobile&&!node.unbound,vpnBound:viaVPN&&!node.unbound});
   }
   if(op==='send'){
    const b=node.links.get(sid);
    if(!b)return;
    const packet=JSON.parse(Buffer.from(m.data,'base64url').toString());
    assert(m.data.length<=32768);
    if(cut&&packet.t==='direct')return;
    if(corruptReceipt&&packet.t==='direct'){
     const d=JSON.parse(packet.json);
     if(d.t==='receipt'){
      d.digest='bad';packet.json=JSON.stringify(d);
      m.data=Buffer.from(JSON.stringify(packet)).toString('base64url');
     }
    }
    if(diag&&packet.t==='sdp')console.log('SDP',packet.desc.type, (packet.desc.sdp.match(/^a=candidate:/gm)||[]).length,'mDNS',packet.desc.sdp.includes('.local'));
    if(diag&&packet.t==='fallback')console.log('fallback via',phone?'android':'windows');
    if(packet.t==='sdp'){
     assert(!packet.desc.sdp.includes(' typ relay')&&!packet.desc.sdp.includes(' typ srflx'));
     assert(!packet.desc.sdp.match(/^m=(audio|video)/m));
    }
    send(b.node,{type:'data',sid:b.sid,data:m.data});
   }
   if(op==='close'){
    const b=node.links.get(sid);
    if(b){node.links.delete(sid);b.node.links.delete(b.sid);send(b.node,{type:'closed',sid:b.sid,reason:'closed'});}
    for(const [k,v] of tickets)if(v.sid===sid&&v.node===node)tickets.delete(k);
   }
   if(op==='save'){node.report=m.text;send(node,{type:'saved',ok:true});}
  });
  await p.addInitScript(isPhone=>{
   window.channels=[];
   if(!isPhone)Object.defineProperty(window.chrome,'webview',{value:{postMessage:s=>window.bridge(s)}});
   const Native=RTCPeerConnection;
   window.RTCPeerConnection=class extends Native{
    constructor(options){
     if(options.iceServers?.length)throw Error('No ICE service allowed');
     super(options);window.channels.push(this);
    }
   };
   window.addEventListener('DOMContentLoaded',()=>{
    FrameMesh.observe(s=>{
     window.s=s;
     window.peer=s.peers.find(p=>p.sid===s.focus);
    });
    if(isPhone){
     const c=new MessageChannel();
     c.port1.onmessage=e=>window.bridge(e.data);
     window.postMessage('FrameRoomMesh/1',location.origin,[c.port2]);
    }
   });
  },phone);
  await p.goto(origin+'/');
  await p.waitForFunction(()=>!!window.s?.platform);
  if(tlsOnly)await p.evaluate(()=>{window.RTCPeerConnection=null;});
  return node;
 }
 const state=(n,phase)=>n.p.waitForFunction(v=>window.peer?.phase===v,phase);
 const shot=async(n,file)=>{
  if(!out||headlessOnly)return;
  assert(await n.p.evaluate(()=>!s.scan&&s.peers.every(v=>!v.ticket&&!v.code)));
  await n.p.screenshot({path:path.join(out,file+'.png'),animations:'disabled',fullPage:file.endsWith('online')});
 };
 const call=(n,name,...args)=>n.p.evaluate(([fn,...values])=>{FrameMesh[fn](...values);},[name,...args]);
 const focus=(n,name,...args)=>n.p.evaluate(([fn,...values])=>{FrameMesh[fn](s.focus,...values);},[name,...args]);
 async function pair(pc,phone,ui=false){
  if(ui){
   await pc.p.click('#listen');await pc.p.waitForSelector('#qr');
   if(pc.cell||pc.vpn){
    await pc.p.click('#report');await pc.p.waitForFunction(()=>!!s.notice);
    assert(pc.report.includes('попытка TCP — нет')&&!pc.report.match(/FRM[23]|2001:db8|10\.44\.|[0-9a-f]{24}/i));
   }
   const qr=await pc.p.locator('#qr').evaluate(c=>({w:c.width,h:c.height,b:[...c.getContext('2d').getImageData(0,0,c.width,c.height).data]}));
   phone.qr=jsQR(Uint8ClampedArray.from(qr.b),qr.w,qr.h)?.data;
   assert(phone.qr&&phone.qr===last,'QR does not match the invitation');
   await phone.p.click('#scan');await phone.p.click('#join');
  }else{
   await call(pc,'listen',pc.vpn?'10.44.2.23':pc.cell?'2001:db8::fab':peerIp,pc.cell,pc.vpn);await state(pc,'ticket');
   await call(phone,'join',pc.lastTicket);
  }
  await Promise.all([state(pc,'confirm'),state(phone,'confirm')]);
  const digits=n=>n.p.evaluate(()=>peer.code);
  assert((await digits(pc))===(await digits(phone))&&/^\d{6}$/.test(await digits(pc)),'Confirmation differs');
  assert(await pc.p.evaluate(()=>!peer.verified&&!peer.ticket&&channels.length===0));
  if(ui)await phone.p.click('#approve');else await focus(phone,'approve');
  await state(phone,'waiting');
  assert(await phone.p.evaluate(()=>!peer.verified&&channels.length===0&&!FrameMesh.send(s.focus,'blocked')));
  if(ui)await pc.p.click('#approve');else await focus(pc,'approve');
  await Promise.all([state(pc,'online'),state(phone,'online')]);
 }
 let step='init';
 try{
  if(out)fs.mkdirSync(out,{recursive:true});
  const [pc,phone]=await Promise.all([page(),page(true)]);
  await shot(pc,'Windows-start');await shot(phone,'Android-start');
  step='QR and two approvals';
  await pair(pc,phone,!headlessOnly);
  step='direct data';
  for(const node of [pc,phone]){
   if(diag)console.log(await node.p.evaluate(()=>channels.map(c=>[c.iceConnectionState,c.connectionState,c.signalingState])));
   assert.equal(await node.p.evaluate(()=>peer.route),'webrtc');
   await node.p.waitForFunction(()=>peer.stats.received>=2);
  }
  const privateText='Сообщение с Android дошло до ПК';
  if(headlessOnly)await focus(phone,'send',privateText);
  else{await phone.p.fill('#text',privateText);await phone.p.click('#send');}
  await pc.p.waitForFunction(value=>peer.messages.some(m=>m.text===value&&!m.mine),privateText);
  await focus(pc,'send','Всё работает. Проверяю передачу данных.');
  await phone.p.waitForFunction(()=>peer.messages.length===2);
  step='block';
  for(const node of [pc,phone]){
   if(headlessOnly)await focus(node,'testFile');else await node.p.click('#fileTest');
   await node.p.waitForFunction(()=>peer.file.state==='ok');
  }
  if(!headlessOnly){
   await phone.p.evaluate(()=>window.scrollTo(0,0));
   await pc.p.evaluate(()=>window.scrollTo(0,0));
   await shot(pc,'Windows-online');await shot(phone,'Android-online');
  }
  step='redacted report';
  if(headlessOnly)await call(pc,'save');else await pc.p.click('#report');
  await pc.p.waitForFunction(()=>!!s.notice);
  assert(pc.report.includes('SHA-256')&&!pc.report.includes(peerIp)&&!pc.report.includes(privateText)&&!pc.report.match(/FRM1|192\.168|a=candidate|[0-9a-f]{24}/i));
  if(out)fs.writeFileSync(path.join(out,'diagnostic.txt'),pc.report);
  step='one use';
  const extra=await page();
  await call(extra,'join',pc.lastTicket);await state(extra,'closed');
  assert(await extra.p.evaluate(()=>!peer.verified));
  step='RTC to TLS failover';
  await pc.p.evaluate(()=>channels[0].close());
  for(const n of [pc,phone])await n.p.waitForFunction(()=>peer.route==='tls'&&peer.stats.received>0);
  await focus(phone,'send','После смены маршрута');
  await pc.p.waitForFunction(()=>peer.messages.at(-1).text==='После смены маршрута');
  step='disconnect';
  if(headlessOnly)await focus(pc,'close');else await pc.p.click('#disconnect');
  await state(phone,'closed');
  assert(await phone.p.evaluate(()=>!peer.messages.length&&!peer.verified));
  console.log('Mesh: approved DTLS, QR/bridge, echo, two 256 KiB transfers, private report, disconnect OK');
  step='six node lab';
  if(headlessOnly)await call(pc,'selfTest');else await pc.p.click('#selfTest');
  await pc.p.waitForFunction(()=>s.lab&&s.lab.state!=='running',null,{timeout:30000});
  const result=await pc.p.evaluate(()=>s.lab);
  assert.equal(result.state,'ok',result.detail);
  assert.equal(result.passed,15);assert.equal(result.connected,9);
  await shot(pc,'Windows-lab');
  await pc.p.waitForFunction(()=>channels.every(c=>c.connectionState==='closed'));
  console.log('Mesh: six virtual nodes, nine real links, 15 exclusions and 90 round trips OK');
  step='expired QR';
  await extra.p.clock.install();
  await call(extra,'listen',peerIp);
  await state(extra,'ticket');
  await extra.p.clock.fastForward(121000);
  await state(extra,'closed');
  assert(await extra.p.evaluate(()=>!peer.ticket&&!peer.code&&peer.detail.includes('истекло')));
  await call(extra,'save');
  await extra.p.waitForFunction(()=>s.notice);
  assert(!extra.report.includes(peerIp)&&!extra.report.includes('FRM1')&&extra.report.includes('истекло'));
  console.log('Mesh: expired invitation cleared, status saved safely OK');
  step='fallback';
  tlsOnly=true;
  const [a,b]=await Promise.all([page(),page(true)]);
  await pair(a,b);
  assert.equal(await a.p.evaluate(()=>peer.route),'tls');
  await focus(a,'testFile');await b.p.waitForFunction(()=>peer.stats.rx>260000);
  await a.p.waitForFunction(()=>peer.file.state==='ok');
  await b.deliver({type:'network',network:'mobile'});
  await a.p.waitForFunction(()=>peer.network==='mobile'&&peer.changes===1);
  corruptReceipt=true;
  await focus(a,'testFile');
  await a.p.waitForFunction(()=>peer.file.state==='error');
  corruptReceipt=false;
  cut=true;
  await a.p.waitForFunction(()=>peer.stats.missed>0);
  const received=await b.p.evaluate(()=>peer.stats.received);
  cut=false;
  await b.p.waitForFunction(prev=>peer.stats.received>prev,received);
  step='lost peer';
  await a.p.clock.install();
  cut=true;
  await a.p.clock.fastForward(20000);
  await state(a,'closed');await state(b,'closed');
  assert(await a.p.evaluate(()=>peer.detail.includes('перестало отвечать')));
  cut=false;
  await call(b,'join',invite('192.168.23.10'));await state(b,'closed');
  assert(await b.p.evaluate(()=>peer.detail.includes('мобильную сеть')));
  await call(b,'save');await b.p.waitForFunction(()=>s.notice);
  assert(!b.report.match(/192\.168|FRM1|[0-9a-f]{24}/i));
  step='mobile mode';
  tlsOnly=false;
  const [desktop,android]=await Promise.all([page(false,true),page(true,true)]);
  const cellular={type:'network',network:'mobile',mobileState:'ready',mobileV4:true,mobileV6:true};
  const wifi={...cellular,network:'wifi',mobileState:'other',mobileV4:false,mobileV6:false};
  const v6code=invite('2001:db8::fab',true);
  await call(desktop,'listen',peerIp,true);
  await call(desktop,'listen','2001:db8::fab',false);
  await call(desktop,'listen','2001:db8:10::c',true);
  await call(desktop,'join',v6code);
  assert(await desktop.p.evaluate(()=>!s.peers.length&&!!s.error));
  if(!headlessOnly){
   await call(desktop,'refresh');await desktop.p.waitForFunction(()=>!s.error);
   await desktop.p.click('#mobileMode');
   assert.equal(await desktop.p.locator('#adapter option').count(),2);
   await shot(desktop,'Windows-4G');
   await shot(android,'Android-4G');
  }
  await pair(desktop,android,!headlessOnly);
  assert(last.startsWith('FRM2|2001:db8:'),'Expected global v6 preference');
  assert(await desktop.p.evaluate(()=>peer.incoming&&peer.secure&&peer.bound));
  for(const n of [desktop,android]){
   await n.p.waitForFunction(()=>peer.stats.received>=2);
   assert(await n.p.evaluate(()=>peer.mobile&&peer.bound&&peer.route==='tls'&&peer.family==='IPv6'&&!channels.length));
   await focus(n,'testFile');await n.p.waitForFunction(()=>peer.file.state==='ok');
   await focus(n,'send','Проверка сотовой сети');
   await call(n,'save');await n.p.waitForFunction(()=>s.notice);
   assert(n.report.includes('по сотовой сети — да')&&n.report.includes('IPv6')&&!n.report.match(/2001:db8|FRM2|Проверка сотовой|[0-9a-f]{24}/i));
  }
  await desktop.p.waitForFunction(()=>peer.messages.length===2);
  if(!headlessOnly)assert(await desktop.p.evaluate(()=>['tcpStep','tlsStep','boundStep'].every(id=>document.getElementById(id).dataset.done==='true')&&document.getElementById('summary').textContent.includes('Получен ответ')));
  await android.deliver(wifi);
  await state(android,'closed');await state(desktop,'closed');
  assert(await android.p.evaluate(()=>peer.detail.includes('изменилась')&&!peer.verified));
  step='mobile preflight';
  const before=android.joins;
  for(const [event,reason] of [[wifi,'Wi-Fi'],[{...cellular,mobileState:'vpn'},'VPN'],[{...cellular,mobileV6:false},'IPv6']]){
   await android.deliver(event);await call(android,'join',v6code);await state(android,'closed');
   assert(await android.p.evaluate(word=>peer.detail.includes(word)&&!peer.bound,reason));
  }
  await android.deliver({...cellular,mobileV4:false});await call(android,'join',invite('192.0.2.48',true));await state(android,'closed');
  assert(await android.p.evaluate(()=>peer.detail.includes('IPv4')));
  assert.equal(android.joins,before);
  await android.deliver(cellular);
  android.unbound=true;
  await call(desktop,'listen','192.0.2.48',true);await state(desktop,'ticket');
  await call(android,'join',desktop.lastTicket);await state(android,'closed');await state(desktop,'closed');
  assert(await android.p.evaluate(()=>peer.detail.includes('привязки')&&!peer.bound&&!channels.length));
  console.log('Mesh: simulated cellular binding and TLS-only exchange, checked v6 priority, VPN/Wi-Fi, missing routes, network changes and unbound rejection');
  step='vpn session';
  const [host,guest]=await Promise.all([page(false,false,true),page(true,false,true)]);
  const vpn6=invite('2001:db8::d',false,true);
  await call(host,'listen','10.44.2.23',false,false);
  await call(host,'listen','10.44.2.23',true,true);
  await call(host,'listen','127.0.0.1',false,true);
  await call(host,'join',vpn6);
  assert(await host.p.evaluate(()=>!s.peers.length&&!!s.error));
  if(!headlessOnly){
   await call(host,'refresh');await host.p.waitForFunction(()=>!s.error);
   assert.equal(await host.p.locator('#adapter option').count(),2);
   await host.p.click('#vpnMode');
   assert.equal(await host.p.locator('#adapter option').count(),2);
   await shot(host,'Windows-VPN');await shot(guest,'Android-VPN');
  }
  await pair(host,guest,!headlessOnly);
  assert(last.startsWith('FRM3|10.44.'),'Expected private tunnel first');
  for(const n of [host,guest]){
   await n.p.waitForFunction(()=>peer.stats.received>=2);
   assert(await n.p.evaluate(()=>peer.vpn&&!peer.mobile&&peer.bound&&peer.route==='tls'&&peer.family==='IPv4'&&!channels.length));
   await focus(n,'testFile');await n.p.waitForFunction(()=>peer.file.state==='ok');
   await focus(n,'send','Тест маршрута');
   n.report='';
   await call(n,'save');await n.p.waitForFunction(()=>!!s.notice);
   assert(n.report.includes('через VPN — да')&&!n.report.match(/10\.44|2001:db8|FRM3|Тест маршрута|[0-9a-f]{24}/i));
  }
  await host.p.waitForFunction(()=>peer.messages.length===2);
  await guest.deliver(cellular);await state(guest,'closed');await state(host,'closed');
  assert(await guest.p.evaluate(()=>!peer.verified&&peer.detail.includes('VPN')&&peer.changes===1));
  step='mode mismatch';
  const count=guest.joins;
  await call(guest,'join',vpn6);await state(guest,'closed');
  assert(await guest.p.evaluate(()=>peer.detail.includes('нет активной сети VPN')));
  await guest.deliver({...tunnel,vpnV6:false});await call(guest,'join',vpn6);await state(guest,'closed');
  assert(await guest.p.evaluate(()=>peer.detail.includes('IPv6')&&peer.detail.includes('VPN')));
  await call(guest,'join',v6code);await state(guest,'closed');
  assert(await guest.p.evaluate(()=>!peer.bound&&peer.detail.includes('VPN')));
  await call(guest,'join',invite('10.44.2.23'));await state(guest,'closed');
  assert(await guest.p.evaluate(()=>peer.detail.includes('VPN')));
  assert.equal(guest.joins,count);
  await guest.deliver(tunnel);
  await call(host,'listen','2001:db8::d',false,true);await state(host,'ticket');
  guest.unbound=true;
  await call(guest,'join',host.lastTicket);await state(guest,'closed');await state(host,'closed');
  assert(await guest.p.evaluate(()=>peer.detail.includes('VPN')&&!peer.verified&&!channels.length));
  console.log('Mesh: VPN UI, simulated private tunnel route, FRM3 TLS-only data, family mismatch, VPN loss, failed binding, no public fallback OK');
  assert.deepEqual(failures,[]);
  console.log('Mesh: direct TLS fallback, bad receipt, network change, probe recovery, dropout and mobile hint OK');
 }catch(e){console.error('Mesh test stage:',step);throw e;}
 finally{await browser.close();}
}
run().catch(e=>{console.error(e.stack?.slice(0,750));process.exitCode=1;});
