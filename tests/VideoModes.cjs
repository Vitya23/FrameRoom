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
    await p.goto(site+'/');
    await click('tabPeople');await p.fill('#nick','Тест');await click('createUser');
    await open();
    assert.equal(await p.inputValue('#quickQuality'),'games');
    await click('qualityBtn');
    assert(await p.isHidden('#manualVideo'));
    assert.match(await p.textContent('#modeSummary'),/2560×1440 · 60 FPS · 22 Мбит/);
    assert(!await p.isChecked('#fixedGame'));
    await click('fixedGame');
    assert.match(await p.textContent('#modeSummary'),/напрямую/);
    assert.equal((await read()).fixedGame,true);
    assert.equal(await p.inputValue('#quickQuality'),'games-fixed');
    assert(!await p.isChecked('#relayCast'));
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
    assert(await p.isDisabled('#videoModes input[value=movies]'));
    await p.reload();await open();
    await p.selectOption('#quickQuality','games-fixed');
    await click('qualityBtn');assert(await p.isChecked('#fixedGame'));
    assert.match(await p.textContent('#budgetHint'),/Увеличьте лимит/);
    await p.selectOption('#videoBudget','30');
    await p.keyboard.press('Escape');
    await p.evaluate(()=>{
      const start=FrameRelay.Publisher.prototype.publish;
      FrameRelay.Publisher.prototype.publish=function(stream,options){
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
    assert.deepEqual(errors,[]);
    console.log('Games, movies, manual migration, privacy defaults, RTP startup and upload limits OK');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
