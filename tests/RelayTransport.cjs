// Isolated synthetic WebRTC transport lab. No display capture, media or external signalling.
// FR_PW = playwright-core path, FR_CHROME = Chromium executable. Uses only the test target
// for DevTools network emulation. Compare *observed* echo RTT, never assume the emulator
// has applied its requested latency exactly. Both peers run in the same test page.
'use strict';
const {chromium}=require(process.env.FR_PW||'playwright-core');
const path=require('node:path');
const modes=(process.env.FR_MODES||'v2,retry,reliable').split(',');
const delays=(process.env.FR_DELAYS||'0,8').split(',').map(Number);
const rate=Number(process.env.FR_MBPS||100);
const seconds=Number(process.env.FR_SECONDS||5);
const keySize=Number(process.env.FR_IDR||240000);
const deltaSize=Number(process.env.FR_DELTA||43000);
const reps=Number(process.env.FR_REPS||1);
async function run(){
  const browser=await chromium.launch({...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
    headless:true,args:['--disable-background-networking','--mute-audio','--disable-background-timer-throttling']});
  try{
    for(const delay of delays)for(let r=0;r<reps;r++)for(const mode of r%2?[...modes].reverse():modes){
      const p=await browser.newPage();
      const url='http://127.0.0.1:57863/test/';
      await p.route('**/*',route=>route.request().url()===url?
        route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>'}):route.abort());
      await p.routeWebSocket('**/*',s=>s.close());
      await p.goto(url);
      for(const file of ['relay-codec','relay-wire'])await p.addScriptTag({path:path.resolve(__dirname,'../app/stream/'+file+'.js')});
      const cdp=await p.context().newCDPSession(p);
      await cdp.send('Network.enable');
      if(delay||rate<100)await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:delay,
        downloadThroughput:rate?rate*125000:-1,uploadThroughput:rate?rate*125000:-1,packetLoss:0,packetQueueLength:512});
      const result=await p.evaluate(async({mode,keySize,deltaSize,seconds})=>{
        const W=FrameRelayWire;
        const a=new RTCPeerConnection({iceServers:[]}),b=new RTCPeerConnection({iceServers:[]});
        const sleep=n=>new Promise(resolve=>setTimeout(resolve,n));
        const time=()=>performance.now(),startTimes=new Map(),arrival=[],delivery=[],delays=[];
        let requests=0,sent=0,incoming=0,wireBytes=0,acceptedBytes=0,shed=0,keys=0;
        let maxBuffer=0,requestAt=-Infinity,forceAt=Infinity,keyAt=-Infinity,rtt=0,headerStarts=0;
        const pair=await W.identity(),identity=await W.importKey(pair.publicKey);
        const request=()=>{
          if(time()-requestAt<360||forceAt!==Infinity)return;
          requestAt=time();requests++;
          forceAt=Math.max(requestAt+rtt,keyAt+285);
        };
        const receiver=new W.Reader(identity,(payload,meta)=>{
          const now=time();delivery.push(now);delays.push(now-startTimes.get(meta.ts));acceptedBytes+=payload.length;
          if(meta.key)forceAt=Infinity;
          return true;
        },request,()=>{});
        const dc=mode==='app'?W.channel(a):a.createDataChannel('fr-video-v1',{
          ordered:true,...(mode==='v2'?{maxPacketLifeTime:220}:mode==='retry'?{maxRetransmits:2}:{})});
        const link={dc,waitKey:true},budget=new W.Budget(Infinity);
        const open=new Promise(resolve=>dc.onopen=resolve);
        a.onicecandidate=e=>{if(e.candidate)b.addIceCandidate(e.candidate);};
        b.onicecandidate=e=>{if(e.candidate)a.addIceCandidate(e.candidate);};
        b.ondatachannel=({channel})=>{
          channel.binaryType='arraybuffer';
          channel.onmessage=e=>{
            if(typeof e.data==='string'){channel.send(e.data);return;}
            const h=new DataView(e.data),now=time();
            if(!h.getUint32(4)){headerStarts++;arrival.push(now);}
            wireBytes+=e.data.byteLength-12;incoming++;receiver.push(e.data);
          };
        };
        await a.setLocalDescription(await a.createOffer());await b.setRemoteDescription(a.localDescription);
        await b.setLocalDescription(await b.createAnswer());await a.setRemoteDescription(b.localDescription);
        await Promise.race([open,sleep(7000).then(()=>{throw Error('RTC timeout');})]);
        for(let i=0;i<4;i++){
          const ping=new Promise(resolve=>dc.onmessage=resolve),t=time();dc.send('echo');
          await Promise.race([ping,sleep(1500).then(()=>{throw Error('Echo timeout');})]);
          if(i)rtt+=(time()-t)/3;
        }
        const key=new Uint8Array(keySize),delta=new Uint8Array(deltaSize);
        const count=Math.round(60*seconds),start=time();
        for(let n=1;n<=count;n++){
          const wait=start+1000*(n-1)/60-time();
          if(wait>0)await sleep(wait);
          const now=time(),isKey=n===1||now-keyAt>=2000||now>=forceAt;
          if(isKey){keys++;keyAt=now;forceAt=Infinity;}
          const ts=Math.round((n-1)*1e6/60);
          startTimes.set(ts,now);
          const packets=await W.pack(pair.privateKey,n,isKey?key:delta,{key:isKey,codec:'hvc1.1.6.L153.B0',width:2560,height:1440,ts});
          for(const packet of packets){
            if(!W.send(link,packet,budget,22000,request)){shed++;break;}
            sent++;
          }
          maxBuffer=Math.max(maxBuffer,dc.bufferedAmount);
        }
        const elapsed=time()-start,live=delivery.length;
        for(let i=0;i<20&&incoming<sent;i++)await sleep(50);
        await receiver.queue;
        const end=time();
        const quantile=(a,q)=>a.length?Math.round(a[Math.floor(q*(a.length-1))]):null;
        const longest=(arr)=>arr.length?Math.round(Math.max(arr[0]-start,...arr.slice(1).map((n,i)=>n-arr[i]),Math.max(0,start+elapsed-arr.at(-1)))):null;
        const perSec=Array.from({length:seconds},(_,i)=>delivery.filter(t=>t>=start+i*1000&&t<start+(i+1)*1000).length);
        const report={mode,rtt:Math.round(rtt),count,elapsed:Math.round(elapsed),sent,incoming,headerStarts,shed,keys,perSec,
          live,delivered:delivery.length,requests,...receiver.drops,
          maxBufferKB:Math.round(maxBuffer/1e3),maxGap:longest(delivery),maxArrivalGap:longest(arrival),
          delay50:quantile(delays.sort((a,b)=>a-b),.5),delay95:quantile(delays,.95),delayMax:quantile(delays,1),
          wireMB:+(wireBytes/1e6).toFixed(2),validMB:+(acceptedBytes/1e6).toFixed(2),drain:Math.round(end-start-elapsed)};
        dc.close();a.close();b.close();
        return report;
      },{mode,seconds,keySize,deltaSize});
      console.log(JSON.stringify({delay,rate,keySize,deltaSize,...result}));
      await p.close();
    }
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
