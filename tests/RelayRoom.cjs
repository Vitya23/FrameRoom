// node tests/RelayRoom.cjs (playwright-core + Chrome, or FR_PW / FR_CHROME).
// Set FR_DIRECT_RATE=1 to run the manual direct bitrate scenario instead.
// Also set FR_REJOIN=1 to reload one viewer through the update return path.
// With FR_DIRECT_RATE=1, set FR_HOST_REJOIN=1 to reload the synthetic host.
// Three clean, independent browser contexts. No server, test build, capture
// permission or real account required. Permit WebRTC between local processes.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const path=require('node:path');
const assert=require('node:assert/strict');
const site='http://127.0.0.1:57863';
const app=path.resolve(__dirname,'../app');
const direct=process.env.FR_DIRECT_RATE==='1';
const rejoin=direct&&process.env.FR_REJOIN==='1';
const hostRejoin=direct&&process.env.FR_HOST_REJOIN==='1';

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
    let loads=0;
    pages.set(name,p);p.setDefaultTimeout(14000);
    p.on('pageerror',e=>errors.push(name+' '+e.message));
    await p.exposeFunction('registerProfile',id=>{profiles.set(id,p);});
    await p.exposeFunction('dialProfile',async(id,from,offer)=>{
      const other=profiles.get(id);
      assert(other&&profiles.get(from)===p);
      return other.evaluate(({from,offer})=>discovery.accept(from,offer),{from,offer});
    });
    await p.routeWebSocket('**/*',s=>s.close());
    if(rejoin||hostRejoin)await p.addInitScript(()=>{
      // Capture the real public API on initial load and after a page reload.
      // Leave admission, the profile store and handshake implementations intact.
      Object.defineProperty(window,'setupCircle',{configurable:true,set(setup){
        Object.defineProperty(window,'setupCircle',{configurable:true,writable:true,
          value:(...args)=>window.testCircle=setup(...args)});
      }});
      Object.defineProperty(window,'setupUpdates',{configurable:true,set(setup){
        Object.defineProperty(window,'setupUpdates',{configurable:true,writable:true,
          value:opts=>{window.testUpdates=opts;return setup(opts);}});
      }});
    });
    await p.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.origin!==site)return r.abort();
      // This suite drives the media engine directly through its standalone fixture.
      if(u.pathname==='/stream/lumo-v3.js')return r.fulfill({contentType:'text/javascript',body:''});
      if(u.pathname==='/stream/vdoninja-sdk.js')return r.fulfill({
        contentType:'text/javascript',body:'window.VDONinjaSDK='+Discovery.toString()+';'
      });
      if(u.pathname==='/'){loads++;return r.fulfill({path:path.join(app,'index.html')});}
      if(hostRejoin&&name==='Host'&&loads>1&&u.pathname==='/video-list'&&
        r.request().headers()['x-frame-video']==='monitor'){
        return r.fulfill({json:{supported:true,items:[
          {id:'b'.repeat(32),title:'Synthetic monitor',continuity:'a'.repeat(64)}
        ]}});
      }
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
        window.fixtureTrack=track;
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
    await observe(p,name);
    await p.click('#tabPeople');await p.fill('#nick',name);await p.click('#createUser');
    await p.waitForSelector('#meName:has-text("'+name+'")');
    await p.waitForSelector('#peoplePage');
    return p;
  }
  async function observe(p,name){
    await p.evaluate(native=>{
      // Observe without replacing admission, routing or codecs.
      const publish=FrameRelay.Publisher.prototype.publish;
      FrameRelay.Publisher.prototype.publish=function(...args){
        window.caster=this;return publish.apply(this,args);
      };
      const player=window.openRoomPlayer;
      window.openRoomPlayer=(config,...args)=>{
        window.receiver=config.receiver;return player(config,...args);
      };
      if(!native)return;
      // Use the real monitor matcher, substituting only the TEST source list
      // and a generated track for the Windows capture worker.
      const info=FrameSources.info;
      const monitor={id:'c'.repeat(32),mode:'monitor',continuity:'a'.repeat(64),
        close(){},async tune(){}};
      FrameSources.info=track=>track&&track===window.fixtureTrack?monitor:info(track);
      window.nativeRestores=0;
      FrameSources.open=async(item,mode,bounds)=>{
        if(mode!=='monitor'||item.restoredMode!==mode||item.id!=='b'.repeat(32)||
          item.continuity!==monitor.continuity)throw Error('Unexpected restored monitor');
        window.nativeRestores++;
        monitor.id=item.id;
        return navigator.mediaDevices.getDisplayMedia({video:{...bounds,displaySurface:mode}});
      };
    },hostRejoin&&name==='Host');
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
    await host.click('input[name="videoMode"][value="manual"]');
    if(direct){
      step='choose manual bitrate without enabling redistribution';
      assert(await host.isChecked('#adaptive'));
      await host.click('#priority60');
      assert(await host.isChecked('input[name=fps][value="60"]'));
      assert(!await host.isChecked('#adaptive'));
      assert(await host.isChecked('#steadyRate'));
      assert(!await host.isChecked('#relayCast'));
      await host.click('#priority60');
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
      if(process.env.FR_PRIORITY60==='1')await host.click('#priority60');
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
      for(const field of ['#steadyRate','#videoCodec','#quickQuality'])assert(await host.isDisabled(field));
      for(const field of ['#videoRate','#videoBudget','input[name=height][value="1080"]','input[name=fps][value="60"]'])
        assert(await host.isEnabled(field));
      assert(!await host.isChecked('#relayCast'));
    }else assert(await host.evaluate(()=>caster.distributed&&caster.limit===10));

    for(const [p,name] of [[helper,'Helper'],[leaf,'Leaf']]){
      step='request entry and check disclosure '+name;
      await p.click('.cover[data-op=join]');
      if(!direct){
        await p.waitForSelector('#relayNotice');
        assert.equal(await p.isVisible('#relayJoinChoice'),p===helper);
        assert.match(await p.textContent('#relayJoinPrivacy'),/IP/);
        await p.click('#relayJoinAccept');
      }else assert(await p.isHidden('#relayNotice'));
      assert(await host.isHidden('#audienceBtn.request'));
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
        /Входящие фрагменты [\d,]+ Мбит/.test(title)&&/По меткам видео ≈ \d+ кадр/.test(title)&&
        /Поступление \d+ кадр/.test(title)&&/Изменение задержки [+-]?\d+ мс/.test(title)&&
        /Минимум за 30 с[\s\S]*Приём \d+ → декодировано \d+ → на (экране|отрисовку) \d+ FPS/.test(title)&&
        /Декодировано [1-9]\d* кадр/.test(title)&&/Запросы ключевого кадра \d+/.test(title);
    });
    const diagnostic=await leaf.evaluate(async()=>{
      const r=document.getElementById('roomWatch').shadowRoot.getElementById('resolution');
      let report='';
      const old=Object.getOwnPropertyDescriptor(navigator.clipboard,'writeText');
      Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async s=>{report=s;}});
      try{r.click();await Promise.resolve();return report;}
      finally{
        if(old)Object.defineProperty(navigator.clipboard,'writeText',old);
        else delete navigator.clipboard.writeText;
      }
    });
    assert.match(diagnostic,/Мбит\/с фрагменты\/видео/);
    assert.match(diagnostic,/\n0,0 \| /);
    assert(!/https?:|Host|Helper|Leaf|127\.0\.0\.1/.test(diagnostic));
    step='compare compositor frames with an all-dropped WebView playback counter';
    await leaf.evaluate(()=>{
      const v=document.getElementById('roomWatch').shadowRoot.getElementById('film');
      const read=v.getVideoPlaybackQuality.bind(v);
      v.getVideoPlaybackQuality=()=>{
        const q=read();
        return {totalVideoFrames:q.totalVideoFrames,droppedVideoFrames:q.totalVideoFrames};
      };
    });
    await leaf.waitForFunction(()=>/На отрисовку [1-9]\d* FPS · по счётчику воспроизведения 0 FPS/.test(
      document.getElementById('roomWatch').shadowRoot.getElementById('resolution').title));
    await leaf.evaluate(()=>{delete document.getElementById('roomWatch').shadowRoot.getElementById('film').getVideoPlaybackQuality;});
    assert(await host.evaluate(()=>[...caster.connections.values()].every(({publisher})=>
      publisher.pc.getSenders().every(s=>s.track?.kind!=='video'))));
    if(rejoin){
      step='snapshot a direct viewer while a second viewer stays online';
      // Helper has volunteered in settings, but consent to this room is view-only.
      const saved=await helper.evaluate(()=>testCircle.updateSnapshot());
      assert.equal(saved.role,'viewer');
      assert(saved.owner&&saved.session&&saved.directOnly&&saved.distributed);
      await host.evaluate(()=>{window.originalCaster=caster;});
      await leaf.evaluate(()=>{
        const v=document.getElementById('roomWatch').shadowRoot.getElementById('film');
        window.uninterrupted={receiver,pc:receiver.entry.pc,stream:v.srcObject,time:v.currentTime};
      });
      step='interrupt one viewer for update and release its route';
      await helper.evaluate(()=>testCircle.interruptUpdate());
      await helper.waitForSelector('#watchSlot',{state:'hidden'});
      await host.waitForFunction(()=>caster.parents.size===1);
      assert(await leaf.evaluate(()=>receiver===uninterrupted.receiver&&
        uninterrupted.pc.connectionState==='connected'&&receiver.input==='host'));
      step='reload viewer with the same IndexedDB profile and restore without user actions';
      await helper.reload();
      await observe(helper,'Helper');
      await helper.waitForSelector('#meName:has-text("Helper")');
      await helper.evaluate(snapshot=>testCircle.restoreUpdate(snapshot),saved);
      await helper.waitForFunction(()=>{
        const v=document.getElementById('roomWatch').shadowRoot.getElementById('film');
        return window.receiver?.input==='host'&&v.videoWidth===1280&&v.videoHeight===720&&
          !v.paused&&v.currentTime>0&&v.srcObject.getAudioTracks().some(t=>t.readyState==='live');
      },null,{timeout:35000});
      await host.waitForFunction(()=>caster.parents.size===2);
      assert(await host.evaluate(()=>caster===originalCaster&&caster.directOnly&&!caster.edges.size&&
        [...caster.parents.values()].every(parent=>parent===null)));
      assert(await host.isHidden('#audienceBtn.request'));
      assert(await helper.isHidden('#relayNotice'));
      assert(await helper.evaluate(previous=>{
        const next=testCircle.updateSnapshot();
        return next.role==='viewer'&&next.owner===previous.owner&&next.session===previous.session&&
          receiver.directOnly&&receiver.upload===0&&!receiver.edges.size&&!receiver.forwardedBytes;
      },saved));
      assert(await leaf.evaluate(()=>{
        const v=document.getElementById('roomWatch').shadowRoot.getElementById('film');
        return receiver===uninterrupted.receiver&&receiver.entry.pc===uninterrupted.pc&&
          uninterrupted.pc.connectionState==='connected'&&v.srcObject===uninterrupted.stream&&
          !v.paused&&v.currentTime>uninterrupted.time;
      }));
      console.log('Viewer update reload restored the same session without approval or forwarding, other viewer stayed connected');
    }
    if(hostRejoin){
      step='snapshot host for restart with both viewers approved';
      const saved=await host.evaluate(()=>testUpdates.snapshot());
      assert(saved,'the active native monitor must have a restorable snapshot');
      for(const p of [helper,leaf])await p.evaluate(()=>{
        window.beforeUpdate={receiver,session:testCircle.updateSnapshot().session};
      });
      step='restart the host page and restore the original monitor';
      await host.evaluate(snapshot=>testUpdates.interrupt(snapshot),saved);
      await host.reload();
      await observe(host,'Host');
      await host.waitForSelector('#meName:has-text("Host")');
      await host.evaluate(snapshot=>testUpdates.restore(snapshot),saved);
      await host.waitForSelector('body[data-state=live]',{timeout:30000});
      await host.waitForFunction(()=>window.caster?.parents.size===2,null,{timeout:40000});
      assert(await host.evaluate(()=>nativeRestores===1&&caster.directOnly&&!caster.edges.size&&
        caster.profile.kbits===4300&&[...caster.parents.values()].every(parent=>parent===null)));
      assert(await host.isHidden('#audienceBtn.request'));
      step='verify both viewers automatically returned after host restart';
      for(const p of [helper,leaf]){
        await p.waitForFunction(()=>{
          const v=document.getElementById('roomWatch').shadowRoot.getElementById('film');
          return receiver!==beforeUpdate.receiver&&receiver.input==='host'&&v.videoWidth===1280&&
            v.videoHeight===720&&!v.paused&&v.currentTime>0&&v.srcObject.getAudioTracks().some(t=>t.readyState==='live');
        },null,{timeout:30000});
        assert(await p.isHidden('#relayNotice'));
        assert(await p.evaluate(()=>testCircle.updateSnapshot().session===beforeUpdate.session&&
          receiver.directOnly&&!receiver.upload&&!receiver.edges.size&&!receiver.forwardedBytes));
      }
      console.log('Host update reload restored the original monitor and two admitted viewers automatically');
    }
    if(direct){
      step='apply a live bitrate and upload cap without replacing direct connections';
      await host.evaluate(()=>{
        window.beforeQuality={caster,track:fixtureTrack,peers:Array.from(caster.connections,
          ([id,{publisher}])=>[id,publisher.pc])};
      });
      for(const p of [helper,leaf])await p.evaluate(()=>{
        const v=document.getElementById('roomWatch').shadowRoot.getElementById('film');
        window.beforeQuality={receiver,pc:receiver.entry.pc,stream:v.srcObject};
      });
      await host.click('#adjust');
      await host.selectOption('#videoRate','6800');
      await host.selectOption('#videoBudget','5');
      assert(await host.isDisabled('#qualityDone'),'insufficient upload cap for both admitted viewers');
      await host.selectOption('#videoBudget','30');
      assert.equal(await host.textContent('#qualityDone'),'Применить в эфире');
      assert(await host.evaluate(()=>caster.limit===20&&caster.profile.kbits===4300));
      await host.click('#qualityDone');
      await host.waitForSelector('#qualityBox',{state:'hidden'});
      assert(await host.evaluate(()=>caster===beforeQuality.caster&&fixtureTrack===beforeQuality.track&&
        fixtureTrack.readyState==='live'&&caster.directOnly&&caster.limit===30&&caster.profile.kbits===6800&&
        caster.parents.size===2&&!caster.edges.size&&beforeQuality.peers.length===2&&
        beforeQuality.peers.every(([id,pc])=>caster.connections.get(id)?.publisher.pc===pc&&pc.connectionState==='connected')));
      for(const p of [helper,leaf]){
        await p.waitForFunction(()=>receiver.kbits===6800);
        await p.evaluate(()=>new Promise((resolve,reject)=>{
          const v=document.getElementById('roomWatch').shadowRoot.getElementById('film');
          const stop=setTimeout(()=>reject(Error('No new frames after quality change')),8500);
          v.requestVideoFrameCallback(()=>v.requestVideoFrameCallback(()=>{clearTimeout(stop);resolve();}));
        }));
        assert(await p.evaluate(()=>{
          const v=document.getElementById('roomWatch').shadowRoot.getElementById('film');
          return receiver===beforeQuality.receiver&&receiver.entry.pc===beforeQuality.pc&&
            beforeQuality.pc.connectionState==='connected'&&v.srcObject===beforeQuality.stream&&
            !v.paused&&v.srcObject.getAudioTracks().some(t=>t.readyState==='live')&&
            receiver.input==='host'&&!receiver.forwardedBytes;
        }));
      }
    }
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
      'Live 4.3 to 6.8 Mbit/s change, encoder statistics, two direct 720p viewers with audio, no forwarding, removal and shutdown OK':
      'Three real isolated profiles, consent, scoped admission, indirect 720p playback, helper removal, recovery and shutdown OK');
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
