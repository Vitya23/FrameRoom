'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../app/stream/friend-network.js'),'utf8');

function build(){
 const clients=[],events=[],timeouts=new Map(),listeners=new Set();
 let serial=0;
 class SDK extends EventTarget{
  constructor(){super();clients.push(this);this.closed=0;this.views=0;}
  connect(){return new Promise((resolve,reject)=>Object.assign(this,{connectOK:resolve,connectError:reject}));}
  publish(){return new Promise((resolve,reject)=>Object.assign(this,{publishOK:resolve,publishError:reject}));}
  async view(){++this.views;}
  async disconnect(){++this.closed;}
  emit(type){this.dispatchEvent(new Event(type));}
 }
 const window=new EventTarget(),document=new EventTarget();
 window.FrameConnect={network(f){listeners.add(f);return ()=>listeners.delete(f);}};
 const ctx={window,document,VDONinjaSDK:SDK,MediaStream:class{},createFrameProfiles:()=>({valid:()=>true,random:()=>String(++serial).padStart(32,'0')}),
  setTimeout(fn,ms){timeouts.set(++serial,{fn,ms});return serial;},clearTimeout:id=>timeouts.delete(id),
  setInterval(){return 1;},clearInterval(){}};
 vm.runInNewContext(src,ctx);
 const make=standalone=>new window.FrameFriendNetwork({id:'test'},{contacts:{peer:{state:'friend'}}},
  {standalone,paths:{close(){}},status:(on,stage)=>events.push([on,stage])});
 function fire(ms){
  const pending=[...timeouts].filter(([,entry])=>entry.ms===ms);
  assert.equal(pending.length,1,'one timer at '+ms+' ms');
  const [id,item]=pending[0];timeouts.delete(id);item.fn();
 }
 return {window,document,make,clients,events,fire,timeouts,listeners,move:network=>listeners.forEach(fn=>fn({network}))};
}
const flush=()=>new Promise(ok=>setImmediate(ok));
(async()=>{
 const {make,clients,fire,events,move,window,document,timeouts,listeners}=build();
 const isolated=make(true);
 isolated.wake(true);isolated.boot();isolated.close();
 assert.equal(clients.length,0);assert.equal(listeners.size,0);
 const net=make(false);
 move('mobile');move('mobile');assert.equal(timeouts.size,1);
 fire(15000);
 assert.equal(net.stage,'retry');assert.equal(clients[0].closed,1);
 fire(8000);assert.equal(clients.length,2);
 clients[0].connectOK();await flush();
 assert.equal(clients[0].publishOK,undefined);
 assert(net.connecting);clients[1].connectOK();await flush();
 fire(15000);assert.equal(clients[1].closed,1);
 document.dispatchEvent(new Event('visibilitychange'));
 window.dispatchEvent(new Event('frameroomactivity'));
 window.dispatchEvent(new Event('online'));
 fire(350);assert.equal(clients.length,3);
 clients[1].publishOK();await flush();assert.equal(net.online,false);assert(net.connecting);
 move('wifi');move('vpn');fire(350);
 assert.equal(clients.length,4);assert.equal(clients[2].closed,1);
 clients[2].connectError(Error('stale'));await flush();assert(net.connecting);
 const live=clients.at(-1);
 live.connectOK();await flush();live.publishOK();await flush();
 assert(net.online);assert.equal(live.views,1);assert.equal(timeouts.size,0);
 let drops=0,probes=0;
 const link={dc:{readyState:'open'},pc:{connectionState:'connected'},lastBeat:Date.now(),at:Date.now(),received:0,drop(){drops++;},
  send(m){if(m.op==='heartbeat'&&m.probe)probes++;return true;}};
 net.links.set('peer',link);
 // A blocked send must be retried with the latest card, independently
 // for each authenticated installation, without moving the active call.
 const oldSend=link.send,delivered=[],other=[];
 const backup={...link,secondary:true,send:m=>{other.push(m.name);return true;}};
 net.standby.set('peer',backup);
 net.cb.profile=()=>({op:'friend',name:'new'});
 link.send=()=>false;
 assert.equal(net.send('peer',{op:'friend',name:'old'}),false);
 assert.equal(link.retryProfile,true);
 link.send=m=>{delivered.push(m.name);return true;};
 net.refresh();net.refresh();
 assert.deepEqual(delivered,['new']);assert.deepEqual(other,['old']);
 assert.equal(net.links.get('peer'),link);
 link.send=()=>false;
 net.send('peer',{op:'friend',name:'last'});
 net.book.contacts.peer.state='blocked';
 link.send=m=>{delivered.push(m.name);return true;};net.refresh();
 assert.deepEqual(delivered,['new']);
 net.book.contacts.peer.state='friend';net.standby.clear();
 link.send=oldSend;delete link.retryProfile;delete net.cb.profile;
 console.log('PASS congestion retries only latest profile, respects block and preserves selected link');
 const ads=[];
 link.send=m=>{if(m.op==='pushRoute')ads.push(m);return true;};
 net.send('peer',{op:'pushRoute',target:'old'});
 net.send('peer',{op:'pushRoute',off:true});
 fire(1000);fire(3000);fire(8000);
 assert.equal(ads.length,5);
 assert(ads.slice(1).every(m=>m.off&&!m.target&&m.routeId===ads[1].routeId&&m.routeId!==ads[0].routeId));
 let refreshed=0;
 net.cb.shareRoute=id=>{assert.equal(id,'peer');refreshed++;net.send(id,{op:'pushRoute',off:true});};
 net.wake();fire(350);assert.equal(refreshed,1);
 net.book.contacts.peer.state='blocked';fire(1000);
 assert.equal(ads.length,6);assert.equal(timeouts.size,0);
 net.book.contacts.peer.state='friend';delete link.routeId;delete net.cb.shareRoute;link.send=oldSend;
 console.log('PASS revocation supersedes pending address, retries bounded, resume rechecks consent and block stops delivery');
 move('mobile');fire(350);assert.equal(live.closed,0);
 link.received++;fire(6000);assert.equal(probes,1);assert.equal(drops,0);
 live.emit('reconnecting');fire(15000);fire(8000);
 assert.equal(drops,0);assert.equal(live.closed,0);
 live.emit('reconnected');assert(net.online);assert.equal(timeouts.size,0);
 net.probe(link);net.probe(link);fire(6000);assert.equal(probes,2);assert.equal(drops,1);
 const stuck={received:0,send:()=>false,drop(){drops++;}};
 net.probe(stuck);fire(6000);assert.equal(drops,2);
 net.links.clear();
 move('wifi');fire(350);
 assert.equal(live.closed,1);
 assert.equal(clients.length,5);assert.equal(net.online,false);assert(net.connecting);
 clients.at(-1).emit('reconnectFailed');assert.equal(net.stage,'retry');
 net.wake(true);fire(350);assert.equal(clients.length,6);
 clients.at(-1).connectError(Error('offline'));await flush();assert.equal(net.stage,'retry');
 net.close();window.dispatchEvent(new Event('online'));move('wifi');
 assert.equal(listeners.size,0);assert.equal(timeouts.size,0);
 assert(events.some(([on,stage])=>on&&stage==='online'));
 console.log('PASS discovery timeouts, late results, simultaneous wakeups, network change, established peer, close and standalone privacy');
})().catch(error=>{console.error(error);process.exitCode=1;});
