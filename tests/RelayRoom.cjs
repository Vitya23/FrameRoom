// node tests/RelayRoom.cjs (playwright-core + Chrome, or FR_PW / FR_CHROME).
// Set FR_DIRECT_RATE=1 to run the manual direct bitrate scenario instead.
// Three clean, independent browser contexts. No server, test build, capture
// permission or real account required. Permit WebRTC between local processes.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const path=require('node:path');
const assert=require('node:assert/strict');
const site='http://127.0.0.1:57863';
const app=path.resolve(__dirname,'../app');
const direct=process.env.FR_DIRECT_RATE==='1';

// Replace VDO.Ninja discovery only. Node exchanges the initial offer/answer.
// The friend channel, its profile authentication and all subsequent admission
// and media signalling remain real WebRTC connections between pages.
class Discovery extends EventTarget {
  constructor(options){
    super();
    if(options.forceTURN)throw Error('This offline fixture has no TURN service');
    this.connections=new Map();
    window.discovery=this;
  }
  async connect(){}
  async publish(stream,{streamID}){
    this.name=streamID;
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
    if(type==='viewer')register(pc.createDataChannel('friends'));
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
    for(const pair of this.connections.values())for(const c of Object.values(pair))c.pc.close();
  }
}

async function run(){
  const browser=await chromium.launch({
    ...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
    headless:true,args:['--mute-audio','--autoplay-policy=no-user-gesture-required',
      '--disable-background-networking','--disable-background-timer-throttling']
  });
  const pages=new Map(),profiles=new Map(),errors=[];
  let step='start';
  async function participant(name){
    const p=await browser.newPage({viewport:{width:1440,height:900}});
    pages.set(name,p);p.setDefaultTimeout(14000);
    p.on('pageerror',e=>errors.push(name+' '+e.message));
    await p.exposeFunction('registerProfile',id=>{profiles.set(id,p);});
    await p.exposeFunction('dialProfile',async(id,from,offer)=>{
      const other=profiles.get(id);
      assert(other&&profiles.get(from)===p);
      return other.evaluate(({from,offer})=>discovery.accept(from,offer),{from,offer});
    });
    await p.routeWebSocket('**/*',s=>s.close());
    await p.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.origin!==site)return r.abort();
      if(u.pathname==='/stream/vdoninja-sdk.js')return r.fulfill({
        contentType:'text/javascript',body:'window.VDONinjaSDK='+Discovery.toString()+';'
      });
      if(u.pathname==='/')return r.fulfill({path:path.join(app,'index.html')});
      if(/^\/stream\/(assets\/)?[\w.-]+\.(js|css|svg|woff2|webp)$/.test(u.pathname))
        return r.fulfill({path:path.join(app,u.pathname)});
      if(u.pathname==='/hotkeys'||u.pathname==='/session')return r.fulfill({status:204,body:''});
      return r.fulfill({json:{supported:false,available:false,version:'test',current:'test'}});
    });
    await p.addInitScript(()=>{
      Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async({video})=>{
        const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
        canvas.width=video.width.max;canvas.height=video.height.max;
        const stream=canvas.captureStream(30),track=stream.getVideoTracks()[0];
        const settings=track.getSettings.bind(track);
        track.getSettings=()=>({...settings(),displaySurface:video.displaySurface});
        const draw=()=>{
          if(track.readyState==='ended'){clearInterval(timer);return;}
          ctx.fillStyle='#256897';ctx.fillRect(0,0,canvas.width,canvas.height);
          ctx.fillStyle='#fee';ctx.fillRect((performance.now()/4)%canvas.width,0,30,canvas.height);
        };
        const timer=setInterval(draw,33);draw();return stream;
      }});
    });
    await p.goto(site+'/');
    await p.evaluate(()=>{
      // Observe only. Do not patch admission, routing, codec or track logic.
      const publish=FrameRelay.Publisher.prototype.publish;
      FrameRelay.Publisher.prototype.publish=function(...args){
        window.caster=this;return publish.apply(this,args);
      };
      const player=window.openRoomPlayer;
      window.openRoomPlayer=(config,...args)=>{
        window.receiver=config.receiver;return player(config,...args);
      };
    });
    await p.click('#tabPeople');await p.fill('#nick',name);await p.click('#createUser');
    await p.waitForSelector('#meName:has-text("'+name+'")');
    await p.waitForSelector('#peoplePage');
    return p;
  }
  try{
    step='create three profiles';
    const [host,helper,leaf]=await Promise.all(['Host','Helper','Leaf'].map(participant));
    assert.equal(profiles.size,3);
    const code=await host.textContent('#codeText');
    await host.click('[data-filter=pending]');
    for(const [p,name] of [[helper,'Helper'],[leaf,'Leaf']]){
      step='befriend '+name;
      await p.click('#peoplePage [data-add]');await p.fill('#friendCode',code);await p.click('#sendReq');
      await host.click('#friendList [data-op=accept]');
      await p.waitForSelector('#friendList .friend-row:has-text("Host")');
      await p.click('#tabCast');
    }
    step='set capacity and volunteer consent';
    assert.equal(await leaf.evaluate(()=>FrameRelaySettings.help()),0);
    await helper.click('#prefsBtn');await helper.click('#relayHelp');
    await helper.selectOption('#relayUpload','20');await helper.keyboard.press('Escape');
    await host.click('#tabCast');await host.click('#prefsBtn');
    await host.click('#prefsBox [data-go=qualityBtn]');
    if(direct){
      step='choose manual bitrate without enabling redistribution';
      assert(await host.isChecked('#adaptive'));
      await host.click('#adaptive');
      await host.waitForSelector('#steadyRate');
      assert(await host.isChecked('#steadyRate'));
      assert(!await host.isChecked('#relayCast'));
      assert.match(await host.textContent('#profileRate'),/14 Мбит/);
      await host.click('#steadyRate');
      assert.match(await host.textContent('#rateLabel'),/Предел/);
      await host.click('#steadyRate');
      await host.selectOption('#videoRate','4300');
      await host.selectOption('#videoBudget','20');
      assert(await host.evaluate(()=>{
        const prefs=JSON.parse(localStorage.getItem('show-friend.settings.v2'));
        return prefs.steady&&prefs.videoRate==='4300'&&prefs.auto===false;
      }));
    }else{
      await host.click('#relayCast');
      await host.selectOption('#relayHostLimit','10');
      assert(await host.isHidden('#videoBudget'));
    }
    await host.keyboard.press('Escape');
    step='start synthetic personal room';
    await host.click('#showDisplay');
    for(const name of ['Helper','Leaf'])await host.click('#choices .choiceLine:has-text("'+name+'")');
    await host.click('#whoNext');await host.click('#useScreen');await host.selectOption('#quickQuality','720-30');
    await host.click('#primary');await host.waitForSelector('body[data-state=ready] #primary:enabled');
    await host.click('#primary');await host.waitForSelector('body[data-state=live]');
    assert(await host.isDisabled('#relayCast'));
    if(direct){
      assert(await host.evaluate(()=>caster.distributed&&caster.directOnly===true&&caster.limit===20&&
        caster.profile.constant===true&&caster.profile.kbits===4300));
      for(const field of ['#steadyRate','#videoRate','#videoBudget','#quickQuality'])assert(await host.isDisabled(field));
      assert(!await host.isChecked('#relayCast'));
    }else assert(await host.evaluate(()=>caster.distributed&&caster.limit===10));

    for(const [p,name] of [[helper,'Helper'],[leaf,'Leaf']]){
      step='request entry and check disclosure '+name;
      await p.click('.cover[data-op=join]');await p.waitForSelector('#relayNotice');
      assert.equal(await p.isVisible('#relayJoinChoice'),!direct&&p===helper);
      assert.match(await p.textContent('#relayJoinPrivacy'),/IP/);
      await p.click('#relayJoinAccept');
      await host.waitForSelector('#audienceBtn.request');
      assert(await p.isHidden('#watchSlot'),'no media before host approval');
      await host.click('#audienceBtn');
      await host.click('#audienceList .safeItem:has-text("'+name+'") .admit');
      await host.click('#safeClose');
      step='render actual '+name+' stream';
      await p.waitForFunction(()=>{
        const v=document.getElementById('roomWatch').shadowRoot.getElementById('film');
        return v.videoWidth===1280&&v.videoHeight===720&&!v.paused&&
          v.srcObject.getAudioTracks().some(t=>t.readyState==='live');
      });
    }
    if(direct){
      step='verify direct routes, encoder rate and host statistics';
      await host.waitForFunction(()=>caster.parents.size===2&&caster.encodedRate>0);
      assert(await host.evaluate(()=>!caster.edges.size&&[...caster.parents.values()].every(parent=>parent===null)));
      for(const p of [helper,leaf]){
        assert(await p.evaluate(()=>receiver.directOnly===true&&receiver.input==='host'&&
          receiver.upload===0&&!receiver.edges.size&&!receiver.forwardedBytes));
      }
      await host.click('#stats');
      await host.waitForSelector('#captureStats');
      assert.match(await host.textContent('#statsMode'),/4,3\s*Мбит\/с/);
      assert.match(await host.textContent('#captureStats'),/\d\s*Мбит\/с/);
      assert.match(await host.textContent('#relayStats'),/Минимум за 30 с .*вход \d+ → закодировано \d+/);
      await host.click('#done');
    }else{
      step='check relay route';
      await host.waitForFunction(()=>caster.parents.size===2&&caster.edges.size===1);
      await helper.waitForFunction(()=>receiver.forwardedBytes>0);
      assert(await helper.evaluate(()=>receiver.input==='host'&&receiver.upload===20));
      assert(await leaf.evaluate(()=>receiver.input&&receiver.input!=='host'&&!receiver.upload&&!receiver.forwardedBytes));
    }
    await leaf.waitForFunction(()=>{
      const ui=document.getElementById('roomWatch').shadowRoot;
      const title=ui.getElementById('resolution').title;
      return /[1-9]\d* FPS/.test(ui.getElementById('watchFps').textContent)&&
        /Битрейт [\d,]+ Мбит\/с\nЦель /.test(title)&&
        /Минимум за 30 с[\s\S]*Приём \d+ → декодировано \d+ → на экране \d+ FPS/.test(title)&&
        /Декодировано [1-9]\d* кадр/.test(title)&&/Запросы ключевого кадра \d+/.test(title);
    });
    assert(await host.evaluate(()=>[...caster.connections.values()].every(({publisher})=>
      publisher.pc.getSenders().every(s=>s.track?.kind!=='video'))));
    step=direct?'remove one direct viewer and keep streaming':'remove helper and recover direct route';
    await host.click('#audienceBtn');await host.click('#audienceList .safeItem:has-text("Helper") .reject');
    await host.click('#safeClose');await helper.waitForSelector('#watchSlot',{state:'hidden'});
    await host.waitForFunction(()=>caster.parents.size===1&&!caster.edges.size);
    await leaf.waitForFunction(()=>receiver.input==='host');
    await leaf.evaluate(()=>new Promise((resolve,reject)=>{
      const v=document.getElementById('roomWatch').shadowRoot.getElementById('film');
      const stop=setTimeout(()=>reject(Error('No frames after route change')),8500);
      v.requestVideoFrameCallback(()=>v.requestVideoFrameCallback(()=>{clearTimeout(stop);resolve();}));
    }));
    step='stop sharing';
    await host.click('#panic');await host.click('#finishLive');
    await host.waitForSelector('body[data-state=idle]');
    await leaf.waitForSelector('#watchSlot',{state:'hidden'});
    assert.deepEqual(errors,[]);
    console.log(direct?
      'Manual 4.3 Mbit/s target, encoder statistics, two direct 720p viewers with audio, no forwarding, removal and shutdown OK':
      'Three real isolated profiles, consent, approval, indirect 720p playback, helper removal, recovery and shutdown OK');
  }catch(e){
    console.error('RelayRoom failed at',step,errors);
    for(const [name,p] of pages)console.error(name,await p.evaluate(()=>({
      phase:document.body.dataset.state,dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id),
      flash:document.getElementById('flashHead')?.textContent,alert:document.getElementById('alert')?.textContent,
      routes:window.caster?.parents.size,edges:window.caster?.edges.size,frames:window.caster?.encodedFrames,
      received:window.receiver?.frames,forwarded:window.receiver?.forwardedBytes
    })).catch(()=>null));
    throw e;
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
