// Isolated Chromium profile, synthetic display, no server, hardware or real contacts.
// Run with the same FR_CHROME and FR_PW overrides as RelayRoom.cjs.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const site='http://127.0.0.1:57863',app=path.resolve(__dirname,'../app');
const key='show-friend.settings.v2';
const legacy={height:1080,fps:60,fast:false,mode:'monitor',videoCodec:'hevc',auto:false,
  steady:true,priority60:true,videoRate:'14000',videoBudget:'10'};
async function run(){
  const browser=await chromium.launch({...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
    headless:true,args:['--mute-audio','--disable-background-networking']});
  const errors=[];
  try{
    const p=await browser.newPage({viewport:{width:1280,height:740}});
    p.setDefaultTimeout(8000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.routeWebSocket('**/*',s=>s.close());
    await p.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.origin!==site)return r.abort();
      if(u.pathname==='/stream/vdoninja-sdk.js')return r.fulfill({contentType:'text/javascript',
        body:'window.VDONinjaSDK=class extends EventTarget {async connect(){}async publish(){}async disconnect(){}}'});
      if(u.pathname==='/')return r.fulfill({path:path.join(app,'index.html')});
      if(/^\/stream\/(assets\/)?[\w.-]+\.(js|css|svg|woff2|webp)$/.test(u.pathname))
        return r.fulfill({path:path.join(app,u.pathname)});
      if(['/session','/hotkeys'].includes(u.pathname))return r.fulfill({status:204,body:''});
      return r.fulfill({json:{available:false,supported:false,current:'test',version:'test'}});
    });
    await p.addInitScript(()=>{
      Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async({video})=>{
        window.constraints=video;
        const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
        canvas.width=video.width.max;canvas.height=video.height.max;
        const stream=canvas.captureStream(15),track=stream.getVideoTracks()[0];
        window.captureChanges=[];
        track.applyConstraints=async bounds=>{
          window.captureChanges.push([bounds.height.max,bounds.frameRate.max]);
          if(window.rejectQuality){window.rejectQuality=false;throw Error('Synthetic capture refusal');}
        };
        const read=track.getSettings.bind(track);
        track.getSettings=()=>({...read(),displaySurface:'monitor'});
        const timer=setInterval(()=>track.readyState==='ended'?clearInterval(timer):ctx.fillRect(0,0,32,32),65);
        return stream;
      }});
    });
    const click=id=>p.click('#'+id),select=mode=>p.click('input[name=videoMode][value="'+mode+'"]');
    const open=async()=>{
      await p.waitForSelector('#meName:has-text("Тест")');
      await click('tabCast');await click('showDisplay');await click('whoNext');await click('useScreen');
    };
    const read=()=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
    const apply=async()=>{
      assert.match(await p.textContent('#qualityDone'),/Применить в эфире/);
      await click('qualityDone');await p.waitForSelector('#qualityBox',{state:'hidden'});
      assert(await p.isVisible('body[data-state=live],body[data-state=paused]'));
    };
    await p.goto(site+'/');
    await click('tabPeople');await p.fill('#nick','Тест');await click('createUser');
    await open();
    assert.equal(await p.inputValue('#quickQuality'),'balanced');
    await click('qualityBtn');
    assert(await p.isHidden('#manualVideo'));
    assert.match(await p.textContent('#modeSummary'),/1920×1080 · 60 FPS · 14 Мбит/);
    assert.match(await p.textContent('#budgetHint'),/лимите — 2/);
    assert(await p.isHidden('#fixedGameBox'));
    await select('games');
    assert.match(await p.textContent('#modeSummary'),/2560×1440 · 60 FPS · 22 Мбит/);
    assert(!await p.isChecked('#fixedGame'));
    await click('fixedGame');
    assert.match(await p.textContent('#modeSummary'),/напрямую/);
    assert.equal((await read()).fixedGame,true);
    assert.equal(await p.inputValue('#quickQuality'),'games-fixed');
    assert(!await p.isChecked('#relayCast'));
    await select('economy');
    assert(await p.isHidden('#fixedGameBox'));
    assert.equal(await p.inputValue('#quickQuality'),'economy');
    assert.match(await p.textContent('#modeSummary'),/1280×720 · 60 FPS · 4,3 Мбит/);
    await select('games');
    assert(await p.isChecked('#fixedGame'));
    await click('fixedGame');
    await select('movies');
    assert.match(await p.textContent('#modeSummary'),/2560×1440 · 30 FPS · 14 Мбит/);
    assert.equal((await read()).videoMode,'movies');
    assert(!await p.isChecked('#relayCast'));
    await p.keyboard.press('Escape');
    await click('primary');await p.waitForSelector('body[data-state=ready]');
    assert.equal(await p.evaluate(()=>constraints.frameRate.max),30);
    await click('end');
    await p.evaluate(({key,legacy})=>localStorage.setItem(key,JSON.stringify(legacy)),{key,legacy});
    await p.reload();await open();
    assert.equal(await p.inputValue('#quickQuality'),'1080-60');
    await click('tryGames');await click('qualityBtn');
    assert.equal(await p.inputValue('#videoBudget'),'10');
    assert.match(await p.textContent('#modeSummary'),/60 FPS · 10 Мбит/);
    await select('manual');
    assert.equal(await p.inputValue('#videoCodec'),'hevc');
    assert.equal(await p.inputValue('#videoRate'),'14000');
    assert(await p.isChecked('#priority60'));
    assert(!await p.isChecked('#fast'));
    assert(!await p.isChecked('#adaptive'));
    await select('games');
    assert(await p.isHidden('#videoCodec'));
    const saved=await read();
    for(const [k,v] of Object.entries(legacy))assert.equal(saved[k],v,k);
    assert.equal(saved.videoMode,'games');
    await p.keyboard.press('Escape');await click('end');
    await p.reload();await open();
    assert.equal(await p.inputValue('#quickQuality'),'games');
    assert(await p.isHidden('#tryGames'));
    await p.evaluate(()=>{
      const publish=FrameMedia.Publisher.prototype.publish;
      FrameMedia.Publisher.prototype.publish=function(stream,options){
        window.currentHost=this;
        window.actual={mode:this.rtpMode,hint:stream.getVideoTracks()[0].contentHint,video:options.media.video,
          adaptive:options.adaptive,distributed:!!this.distributed};
        return publish.call(this,stream,options);
      };
    });
    await click('primary');await p.waitForSelector('body[data-state=ready] #primary:enabled');
    assert.deepEqual(await p.evaluate(()=>[constraints.width.max,constraints.height.max,constraints.frameRate.max]),[2560,1440,60]);
    await click('primary');await p.waitForSelector('body[data-state=live]');
    const actual=await p.evaluate(()=>window.actual);
    assert.equal(actual.mode,'games');
    assert.equal(actual.hint,'motion');assert(actual.adaptive);assert(!actual.distributed);
    assert.equal(actual.video.maxFramerate,60);assert.equal(actual.video.maxBitrate,10000000);
    await click('adjust');await select('movies');
    assert.equal((await read()).videoMode,'games');
    assert.equal(await p.evaluate(()=>currentHost.rtpMode),'games');
    await apply();
    assert.equal((await read()).videoMode,'movies');
    assert.deepEqual(await p.evaluate(()=>[currentHost.rtpMode,currentHost.media.video.maxFramerate,captureChanges]),['movies',30,[[1440,30]]]);
    await click('adjust');await select('balanced');await apply();
    assert.deepEqual(await p.evaluate(()=>[!!currentHost.distributed,currentHost.rtpMode,currentHost.media.video.maxFramerate]),[false,'games',60]);
    await p.reload();await open();
    await p.selectOption('#quickQuality','games-fixed');
    await click('qualityBtn');assert(await p.isChecked('#fixedGame'));
    assert.match(await p.textContent('#budgetHint'),/Увеличьте лимит/);
    await p.selectOption('#videoBudget','30');
    await p.keyboard.press('Escape');
    await p.evaluate(()=>{
      const start=FrameRelay.Publisher.prototype.publish;
      FrameRelay.Publisher.prototype.publish=function(stream,options){
        window.session={host:this,audio:stream.getAudioTracks()[0],video:stream.getVideoTracks()[0]};
        window.actual={profile:this.profile,limit:this.limit,direct:this.directOnly};
        return start.call(this,stream,options);
      };
    });
    await click('primary');await p.waitForSelector('body[data-state=ready] #primary:enabled');
    await click('primary');await p.waitForSelector('body[data-state=live]');
    const game=await p.evaluate(()=>window.actual);
    assert.equal(game.direct,true);assert.equal(game.limit,30);
    assert.equal(game.profile.height,1440);assert.equal(game.profile.kbits,22000);
    assert(game.profile.priority60&&game.profile.constant&&game.profile.fps===60);
    assert(!game.profile.adaptiveQuality);
    await click('adjust');await select('economy');await click('cancelQuality');
    assert.equal((await read()).videoMode,'games');
    await click('adjust');assert(await p.isChecked('#videoModes input[value=games]'));
    await select('economy');await apply();
    assert.deepEqual(await p.evaluate(()=>[session.host.automatic,session.host.profile.kbits,captureChanges]),[true,4300,[[720,60]]]);
    await click('adjust');await select('manual');
    assert(await p.isDisabled('#videoCodec'));assert(await p.isDisabled('#steadyRate'));
    assert(await p.isEnabled('#videoRate'));assert(await p.isEnabled('#videoBudget'));
    await p.click('input[name=fps][value="30"]');
    await p.selectOption('#videoRate','14000');await p.selectOption('#videoBudget','10');
    assert(await p.isDisabled('#qualityDone'));assert.match(await p.textContent('#liveChange'),/отдачу/);
    assert.equal((await read()).videoMode,'economy');
    await p.selectOption('#videoBudget','30');await apply();
    assert.deepEqual(await p.evaluate(()=>[session.host.automatic,session.host.profile.fps,session.host.profile.kbits,captureChanges]),
      [false,30,14000,[[720,60],[1080,30]]]);
    await click('adjust');await p.selectOption('#videoRate','6800');await apply();
    assert.deepEqual(await p.evaluate(()=>[session.host.profile.kbits,captureChanges.length]),[6800,2]);
    await click('adjust');await select('balanced');
    await p.evaluate(()=>window.rejectQuality=true);await click('qualityDone');
    await p.waitForSelector('#liveChange.problem');
    assert.match(await p.textContent('#liveChange'),/прежними настройками/);
    assert.equal((await read()).videoMode,'manual');
    assert.equal(await p.evaluate(()=>session.host.profile.kbits),6800);
    await apply();
    assert(await p.evaluate(()=>session.host.automatic&&session.host.profile.kbits===14000&&
      session.host.capture.getAudioTracks()[0]===session.audio&&session.host.capture.getVideoTracks()[0]===session.video&&
      session.video.readyState==='live'&&session.audio.readyState==='live'));
    await click('secondary');await p.waitForSelector('body[data-state=paused]');
    await click('adjust');await select('cinema');await apply();
    assert(await p.evaluate(()=>document.body.dataset.state==='paused'&&!session.video.enabled&&!session.audio.enabled&&session.host.profile.fps===30));
    await click('secondary');await p.waitForSelector('body[data-state=live]');
    await p.evaluate(({key,legacy})=>localStorage.setItem(key,JSON.stringify(legacy)),{key,legacy});
    for(const [id,mode,width,fps,kbits,cap,limit] of [
      ['balanced','games',1920,60,14000,'auto',33],
      ['economy','games',1280,60,4300,'auto',11],
      ['cinema','movies',1920,30,6800,'auto',17],
      ['balanced','games',1920,60,6800,'10',10],
      ['cinema','movies',1920,30,2700,'5',5],
      ['balanced','games',1920,60,2700,'5',5]
    ]){
      await p.reload();await open();
      await p.selectOption('#quickQuality',id);
      await click('qualityBtn');await p.selectOption('#videoBudget',cap);
      assert(await p.isChecked('#videoModes input[value='+id+']'));
      assert(await p.isHidden('#fixedGameBox'));
      assert.match(await p.textContent('#modeSummary'),/один поток для всех/i);
      const saved=await read();
      assert.equal(saved.videoMode,id);assert.equal(saved.videoBudget,cap);
      assert.equal(saved.videoRate,legacy.videoRate);assert.equal(saved.videoCodec,legacy.videoCodec);
      await p.reload();await open();
      assert.equal(await p.inputValue('#quickQuality'),id);
      await p.evaluate(()=>{
        const start=FrameRelay.Publisher.prototype.publish;
        FrameRelay.Publisher.prototype.publish=function(stream,options){
          window.actual={profile:this.profile,limit:this.limit,direct:this.directOnly,hint:stream.getVideoTracks()[0].contentHint};
          return start.call(this,stream,options);
        };
      });
      await click('primary');await p.waitForSelector('body[data-state=ready] #primary:enabled');
      assert.deepEqual(await p.evaluate(()=>[constraints.width.max,constraints.frameRate.max]),[width,fps]);
      await click('primary');await p.waitForSelector('body[data-state=live]');
      const cast=await p.evaluate(()=>window.actual);
      assert(cast.direct&&cast.profile.adaptiveQuality&&cast.profile.constant);
      assert.equal(cast.profile.mode,mode);assert.equal(cast.profile.kbits,kbits);
      assert.equal(cast.profile.fps,fps);assert.equal(cast.profile.priority60,fps===60);
      assert.equal(cast.hint,fps===60?'motion':'detail');assert.equal(cast.limit,limit);
      assert.match(await p.textContent('#statsMode'),/адаптивное качество/);
    }
    assert.deepEqual(errors,[]);
    console.log('Adaptive presets, 2K, manual migration, privacy defaults, RTP startup and upload limits OK');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
