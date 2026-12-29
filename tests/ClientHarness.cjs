'use strict';
const {chromium}=require(process.env.FR_PW||'playwright-core');
const path=require('node:path');
const assert=require('node:assert/strict');
// Optionally pair a new Android APK with the desktop assets from an earlier build.
const app=process.env.FR_DESKTOP_WEB?path.resolve(process.env.FR_DESKTOP_WEB):path.resolve(__dirname,'../app');

// Replace VDO.Ninja discovery only. Node exchanges the initial offer/answer.
// The friend channel, its profile authentication and all subsequent admission
// and media signalling remain real WebRTC connections between pages.
class Discovery extends EventTarget {
  constructor(options){
    super();
    if(options.forceTURN)throw Error('This offline fixture has no TURN service');
    this.connections=new Map();
    window.discoveries??=new Map();
  }
  async connect(){}
  async publish(stream,{streamID}){
    this.name=streamID;
    window.discoveries.set(streamID,this);
    // Older friend tests use this alias. Device publication is a separate SDK.
    if(streamID.startsWith('pf4'))window.discovery=this;
    await window.registerProfile(streamID);
  }
  async describe(pc){
    await pc.setLocalDescription();
    if(pc.iceGatheringState!=='complete')await new Promise(resolve=>{
      const timer=setTimeout(resolve,2500);
      pc.onicegatheringstatechange=()=>{
        if(pc.iceGatheringState==='complete'){clearTimeout(timer);resolve();}
      };
    });
    return pc.localDescription.toJSON();
  }
  link(streamID,type){
    const pc=new RTCPeerConnection({iceServers:[]});
    const uuid=crypto.randomUUID();
    const register=dc=>{
      this.connections.set(uuid,{[type]:{pc,dataChannel:dc}});
      const open=()=>this.dispatchEvent(new CustomEvent('dataChannelOpen',{detail:{uuid,type,streamID}}));
      if(dc.readyState==='open')open();
      else dc.addEventListener('open',open,{once:true});
    };
    if(streamID.startsWith('frd')){
      // The real SDK creates its ordered control channel at the publisher.
      if(type==='publisher')register(pc.createDataChannel('control',{ordered:true}));
      else{
        // Include SCTP in the fixture's initial viewer offer without using
        // this negotiated channel for any application packets.
        pc.createDataChannel('offer',{negotiated:true,id:100});
        pc.ondatachannel=e=>{
          window.fixture.deviceChannel?.(e.channel);
          register(e.channel);
        };
      }
    }else if(type==='viewer')register(pc.createDataChannel('friends'));
    else pc.ondatachannel=e=>register(e.channel);
    return pc;
  }
  async view(id){
    const pc=this.link(id,'viewer');
    const answer=await window.dialProfile(id,this.name,await this.describe(pc));
    await pc.setRemoteDescription(answer);
  }
  async accept(id,offer){
    const pc=this.link(id,'publisher');
    await pc.setRemoteDescription(offer);
    return this.describe(pc);
  }
  async disconnect(){
    if(window.discoveries.get(this.name)===this)window.discoveries.delete(this.name);
    for(const pair of this.connections.values())for(const c of Object.values(pair))c.pc.close();
  }
}

function fixtures(internet){
  const f=window.fixture={pcs:[],audio:new Set(),noise:[],displays:[]};
  // Observe the actual connections and forbid STUN and TURN. Discovery
  // supplies no ICE servers and exchanges descriptions only via Node.
  const local=options=>{
    if(!internet&&options?.iceServers?.length)throw Error('External ICE server in offline test');
  };
  window.RTCPeerConnection=class extends RTCPeerConnection {
    constructor(options){local(options);super(options);f.pcs.push(this);}
    setConfiguration(options){local(options);return super.setConfiguration(options);}
  };
  f.calls=()=>f.pcs.filter(pc=>{
    const tx=pc.getTransceivers();
    return pc.connectionState==='connected'&&tx.length===1&&
      tx[0].currentDirection==='sendrecv'&&tx[0].receiver.track.kind==='audio';
  });
  f.report=async pc=>{
    const stats=await pc.getStats();
    for(const row of stats.values()){
      if(row.type!=='inbound-rtp'||row.kind!=='audio'||!(row.packetsReceived>=10))continue;
      if(/^audio\/opus$/i.test(stats.get(row.codecId)?.mimeType)&&
         (row.totalAudioEnergy>0||row.audioLevel>0))return row;
    }
  };
  f.opus=async()=>{
    for(const pc of f.calls())if(await f.report(pc))return true;
    return false;
  };
  // Alpha stays muted while we identify the direct Bravo-Charlie connection
  // by its audible Opus stream at both ends.
  f.rememberPair=async()=>{
    if(f.calls().length!==2)return false;
    for(const pc of f.calls()){
      const report=await f.report(pc),mic=pc.getSenders()[0].track;
      if(!report||!mic?.enabled)continue;
      f.pair={pc,report,mic,input:f.noise.at(-1).track,receiver:pc.getReceivers()[0].track};
      return true;
    }
    return false;
  };
  f.continues=async()=>{
    const {pc,report,mic,input,receiver}=f.pair,calls=f.calls();
    if(calls.length!==1||calls[0]!==pc||mic!==pc.getSenders()[0].track||
       receiver!==pc.getReceivers()[0].track||input!==f.noise.at(-1).track||
       !mic.enabled||[input,mic,receiver].some(track=>track.readyState!=='live'))return false;
    const next=await f.report(pc);
    if(!next||next.packetsReceived<=report.packetsReceived||
       next.totalAudioEnergy<=report.totalAudioEnergy)return false;
    f.pair.report=next;
    return true;
  };
  const play=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(){
    if(this instanceof HTMLAudioElement&&this.srcObject)f.audio.add(this);
    return play.call(this);
  };
  f.playing=()=>[...f.audio].filter(a=>a.srcObject&&a.srcObject.getAudioTracks().length);
  // Replace the device entry points before any application script runs.
  // No references to the original capture methods are retained.
  Object.defineProperties(MediaDevices.prototype,{
    enumerateDevices:{value:async()=>[]},
    getUserMedia:{value:async options=>{
      if(options?.video&&!options.audio){
        const canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
        const context=canvas.getContext('2d'),stream=canvas.captureStream(24),track=stream.getVideoTracks()[0];
        (f.cameras??=[]).push(track);
        const timer=setInterval(()=>{
          if(track.readyState==='ended'){clearInterval(timer);return;}
          if(f.qr){
            context.fillStyle='#fff';context.fillRect(0,0,640,360);
            context.putImageData(f.qr,Math.floor((640-f.qr.width)/2),Math.floor((360-f.qr.height)/2));
            return;
          }
          context.fillStyle='#4434ad';context.fillRect(0,0,640,360);
          context.fillStyle='#ffd375';context.fillRect(Date.now()/8%620,40,40,280);
        },42);return stream;
      }
      if(!options?.audio||options.video)throw Error('Expected an audio-only call');
      if(f.denyMic)throw new DOMException('Synthetic denial','NotAllowedError');
      const ctx=new AudioContext({sampleRate:48000});
      const dst=ctx.createMediaStreamDestination(),src=ctx.createBufferSource();
      const buffer=ctx.createBuffer(1,48000,48000),samples=buffer.getChannelData(0);
      let seed=1787;
      for(let i=0;i<samples.length;i++){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        samples[i]=(seed/4294967296-.5)*.35;
      }
      src.testMicSource=true;src.buffer=buffer;src.loop=true;src.connect(dst);src.start();
      f.noise.push({ctx,src,track:dst.stream.getAudioTracks()[0]});
      await ctx.resume();return dst.stream;
    }},
    getDisplayMedia:{value:async({video,audio})=>{
      if(!['browser','window','monitor'].includes(video?.displaySurface))throw Error('Expected synthetic display selection');
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
      canvas.width=1280;canvas.height=720;
      const stream=canvas.captureStream(f.fps||30),track=stream.getVideoTracks()[0];
      const read=track.getSettings.bind(track);
      track.getSettings=()=>({...read(),displaySurface:video.displaySurface});
      f.displays.push(track);
      if(f.tabSound&&video.displaySurface==='browser'&&audio){
        const ctx=new AudioContext(),source=ctx.createOscillator(),gain=ctx.createGain();
        const out=ctx.createMediaStreamDestination();
        gain.gain.value=.08;source.connect(gain).connect(out);source.start();await ctx.resume();
        f.tabTrack=out.stream.getAudioTracks()[0];stream.addTrack(f.tabTrack);
      }
      let x=0;
      const draw=()=>{
        if(track.readyState==='ended'){clearInterval(timer);return;}
        ctx.fillStyle='#163254';ctx.fillRect(0,0,1280,720);
        ctx.fillStyle='#9ae794';ctx.fillRect(x,90,40,540);x=(x+12)%1280;
      };
      const timer=setInterval(draw,f.fps===60?16:33);draw();return stream;
    }}
  });
  // Observe real D3D placement requests even in a browser without an HWND.
  Object.defineProperty(window,'FrameLumoWatch',{configurable:true,set(watch){
    const project=watch.project;
    watch.project=function(ui){f.videoProjection=ui;return project.call(this,ui);};
    Object.defineProperty(window,'FrameLumoWatch',{configurable:true,writable:true,value:watch});
  }});
  f.film=()=>document.getElementById('roomWatch')?.shadowRoot?.getElementById('film');
}

async function openClients(lumo=true,internet=false){
  const browser=await chromium.launch({
    ...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
    headless:true,args:['--mute-audio','--use-fake-device-for-media-stream',
      '--autoplay-policy=no-user-gesture-required','--disable-background-networking',
      '--disable-background-timer-throttling','--disable-component-update','--disable-sync',
      ...internet?[]:['--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1','--disable-features=WebRtcHideLocalIpsWithMdns']]
  });
  // Chromium fetches worklets outside Playwright's page route interceptor.
  // Serve only the static processor scripts, bound to an ephemeral loopback port.
  const worklets=new Map(['voice-audio.js','pcm.js'].map(name=>['/stream/'+name,
    require('node:fs').readFileSync(path.join(app,'stream',name))]));
  const server=require('node:http').createServer((req,res)=>{
    if(!worklets.has(req.url)||req.method!=='GET')return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'}).end(worklets.get(req.url));
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const site='http://127.0.0.1:'+server.address().port;
  const pages=new Map(),profiles=new Map(),errors=[];

  async function participant(name,{mobileWeb,androidWeb,hybrid=false,friends=false}={}){
    const handheld=!!(androidWeb||mobileWeb);
    if(mobileWeb&&!hybrid)assert(!internet,'Mobile fixture must use offline discovery');
    const viewport=handheld?{width:390,height:844}:{width:1440,height:900};
    const ctx=await browser.newContext({viewport,isMobile:handheld,hasTouch:handheld,serviceWorkers:'block',permissions:[]});
    if(!internet)await ctx.routeWebSocket('**/*',s=>s.close());
    await ctx.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(internet&&u.origin==='https://turnservers.vdo.ninja')return r.continue();
      if(u.origin!==site)return r.abort();
      if(!internet&&u.pathname===(mobileWeb?'/vdoninja-sdk.js':'/stream/vdoninja-sdk.js'))return r.fulfill({
        contentType:'text/javascript',body:'window.VDONinjaSDK='+Discovery.toString()+';'
      });
      if(androidWeb){
        // This test uses the desktop loopback origin for worklets. Android's
        // real HTTPS asset origin never enables the Windows host endpoints.
        if(u.pathname==='/session'||u.pathname==='/hotkeys')return r.fulfill({status:204});
        if(u.pathname==='/version'||u.pathname==='/check')return r.fulfill({json:{supported:false,available:false}});
        if(worklets.has(u.pathname))return r.continue();
        const file=u.pathname==='/'?'/index.html':u.pathname;
        if(file==='/android-port.js'){
          const body=require('node:fs').readFileSync(path.join(androidWeb,file),'utf8')
           .replace("'https://appassets.androidplatform.net/'", "location.origin+'/'");
          return r.fulfill({contentType:'text/javascript',body});
        }
        if(!/^\/(?:stream\/(?:assets\/)?)?[\w-][\w.-]*\.(?:html|js|css|svg|woff2|ttf|png|webp)$/.test(file))return r.fulfill({status:403});
        return r.fulfill({path:path.join(androidWeb,file)});
      }
      if(hybrid&&u.pathname==='/'){
        const prefix=mobileWeb?'':'stream/';
        const html=require('node:fs').readFileSync(path.join(mobileWeb||app,'index.html'),'utf8');
        const tag='<script defer src="'+prefix+'mesh-meet.js"></script>';
        assert(html.includes(tag));
        return r.fulfill({contentType:'text/html',body:html.includes('mesh-vdo.js')?html:html.replace(tag,'<script defer src="'+prefix+'mesh-vdo.js"></script>'+tag)});
      }
      if(mobileWeb){
        const file=u.pathname==='/'?'/index.html':u.pathname;
        if(!/^\/(?:assets\/)?[\w-][\w.-]*\.(?:html|js|css|svg|woff2|ttf|png|webp)$/.test(file))return r.abort();
        return r.fulfill({path:path.join(mobileWeb,file)});
      }
      if(worklets.has(u.pathname))return r.continue();
      if(!lumo&&u.pathname==='/stream/lumo-v3.js')return r.fulfill({contentType:'text/javascript',body:''});
      if(u.pathname==='/')return r.fulfill({path:path.join(app,'index.html')});
      if(/^\/stream\/(assets\/)?[\w.-]+\.(js|css|svg|woff2|ttf|webp)$/.test(u.pathname))
        return r.fulfill({path:path.join(app,u.pathname)});
      if(u.pathname==='/hotkeys'||u.pathname==='/session')return r.fulfill({status:204,body:''});
      return r.fulfill({json:{supported:false,available:false,version:'test',current:'test'}});
    });
    const p=await ctx.newPage();
    p.setDefaultTimeout(lumo?8000:15000);pages.set(name,p);
    p.on('pageerror',e=>{errors.push(name+' '+e.message);console.error(name,e.stack?.slice(0,420));});
    p.on('requestfailed',r=>{if(r.url().includes('voice'))console.error(r.url(),r.failure());});
    p.on('console',m=>{if(!internet&&m.type()==='error')console.error(name,m.text().slice(0,440));});
    await p.addInitScript(fixtures,internet);
    if(hybrid)await p.addInitScript(()=>{window.frameRoomHybrid=true;});
    if(internet){
      // Use the production SDK, fresh profiles and an actual relay. The only
      // remaining fixture supplies synthetic devices and observes statistics.
      await p.addInitScript(()=>localStorage.setItem('frameroom-privacy-1',JSON.stringify({relayOnly:true})));
      await p.goto(site+'/');
      return p;
    }
    await p.exposeFunction('registerProfile',id=>{
      assert(!mobileWeb||hybrid,'The phone must never publish a stream');
      profiles.set(id,p);
    });
    await p.exposeFunction('dialProfile',async(id,from,offer)=>{
      const other=profiles.get(id);
      assert(other&&other!==p);
      if(androidWeb&&/^frd[0-9a-f]{32}$/.test(id))assert(!from,'Only a device channel can dial its private rendezvous');
      else if(friends&&/^pf[4a][0-9a-f]{32}$/.test(id))assert(profiles.get(from)===p);
      else if(hybrid)assert(!from&&/^frm[0-9a-f]{40}$/.test(id),'Unexpected rendezvous');
      else if(mobileWeb)assert(!from&&/^frd[0-9a-f]{32}$/.test(id),'Phone may only view a device stream');
      else assert(profiles.get(from)===p);
      return other.evaluate(({id,from,offer})=>window.discoveries.get(id).accept(from||id,offer),{id,from,offer});
    });
    await p.goto(site+'/');
    return p;
  }
  return {participant,browser,profiles,pages,server,errors};
}
module.exports={openClients};
