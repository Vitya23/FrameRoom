// node tests/VoiceRoom.cjs with playwright-core + Chrome, or FR_PW / FR_CHROME.
// FR_VOICE_DROP=1 also drops the creator's discovery links in a fresh channel.
// Three isolated profiles. Only generated noise and canvas pixels enter RTC.
'use strict';
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
async function run(){
  const {browser,server,participant:open,pages,profiles,errors}=await openClients(false);
  let step='creating profiles';
  async function participant(name){
    const p=await open(name);
    await p.click('#tabPeople');await p.fill('#nick',name);await p.click('#createUser');
    await p.waitForSelector('#meName:has-text("'+name+'")');
    await p.waitForFunction(()=>!!window.discovery?.name);
    return p;
  }
  async function friends(a,b,name){
    const code=await a.textContent('#codeText');
    await a.click('[data-filter=pending]');
    await b.click('#peoplePage [data-add]');await b.fill('#friendCode',code);await b.click('#sendReq');
    await a.click('#friendList [data-op=accept]');await a.click('[data-filter=all]');
    await b.waitForSelector('#friendList .friend-row:has-text("'+name+'") [data-op=call]:enabled');
  }
  async function connected(p,n){
    await p.waitForFunction(n=>fixture.calls().length===n,n);
    if(n)await p.waitForSelector('#voiceGrid[data-count="'+(n+1)+'"]');
  }
  // Resolve getStats before checking the result, never treat a pending
  // Promise as proof that the connection has already received audio.
  async function waitAudio(page,key='opus'){
    const deadline=Date.now()+12000;
    do{
      if(await page.evaluate(k=>fixture[k](),key))return;
      await page.waitForTimeout(75);
    }while(Date.now()<deadline);
    throw Error('Audio check timed out: '+key);
  }
  const inactive=p=>p.waitForFunction(()=>document.getElementById('voiceBar')?.hidden===true);
  const noNewContacts=async p=>{
    await p.click('#tabPeople');await p.click('[data-filter=all]');
    await p.waitForSelector('#friendList .friend-row:has-text("Alpha")');
    assert.equal(await p.textContent('#allFriends'),'1');
    assert.equal(await p.locator('#friendList .friend-row').count(),1);
  };
  const muted=async p=>{
    await p.waitForSelector('#voiceMic[aria-pressed=true]');
    assert(await p.evaluate(()=>fixture.noise.every(({track})=>track.readyState==='ended')&&
      fixture.calls().every(pc=>pc.getSenders().every(s=>!s.track||!s.track.enabled))));
  };
  try{
    const [a,b,c]=await Promise.all(['Alpha','Bravo','Charlie'].map(participant));
    assert.equal(profiles.size,3);
    step='befriend A-B and A-C only';
    await friends(a,b,'Alpha');await friends(a,c,'Alpha');
    const guests=[b,c];
    await Promise.all(guests.map(noNewContacts));
    const dial=()=>a.click('#friendList .friend-row:has-text("Bravo") [data-op=call]');
    step='decline an incoming call';
    await dial();await b.waitForSelector('#voiceIncoming[open]:has-text("Alpha")');
    await b.click('#voiceDecline');
    await Promise.all([inactive(a),inactive(b),b.waitForSelector('#voiceIncoming',{state:'hidden'})]);
    // The receiving UI rejects a repeat dial for 2.5 s.
    await a.waitForTimeout(2600);
    step='accept one-to-one without a microphone';
    await dial();await b.click('#voiceAccept');
    await Promise.all([connected(a,1),connected(b,1)]);
    await Promise.all([muted(a),muted(b)]);
    for(const p of pages.values())assert.equal(await p.evaluate(()=>fixture.noise.length),0);
    step='turn on Alpha and receive real Opus at Bravo';
    await a.click('#voiceMic');
    await a.waitForSelector('#voiceMic[aria-pressed=false], #voiceError:not([hidden])');
    assert(await a.isVisible('#voiceMic[aria-pressed=false]'));
    await waitAudio(b);
    assert.equal(await a.evaluate(()=>fixture.noise.length),1);
    await b.waitForFunction(()=>fixture.playing().length===1&&!fixture.playing()[0].paused);
    step='set local volume and deafen';
    const slider=b.locator('#voiceGrid .voice-tile:has-text("Alpha") input[type=range]');
    await slider.focus();await slider.press('Home');await slider.press('ArrowRight');
    await b.waitForFunction(()=>fixture.playing()[0]?.volume===.01);
    await slider.press('End');
    await b.waitForFunction(()=>fixture.playing()[0]?.volume===1);
    await b.click('#voiceDeaf');await b.waitForFunction(()=>fixture.playing()[0]?.muted);
    await b.click('#voiceDeaf');await b.waitForFunction(()=>fixture.playing()[0]?.muted===false);
    step='invite Charlie and check the three-way mesh';
    await a.click('#voiceInvite');await a.click('#voiceFriends button:has-text("Charlie")');
    await a.click('#voiceDial');await c.click('#voiceAccept');
    await Promise.all([a,b,c].map(p=>connected(p,2)));
    // Existing speakers keep their track. New callers must opt in to capture.
    await Promise.all([b,c].map(muted));
    assert(await a.evaluate(()=>fixture.noise.length===1&&fixture.noise[0].track.readyState==='live'));
    await waitAudio(c);
    step='Charlie leaves, the private connection stays up';
    await c.click('#voiceHangup');
    await Promise.all([inactive(c),connected(c,0),connected(a,1),connected(b,1)]);
    step='share an animated canvas in parallel';
    async function share(p){
      await p.click('#voiceShare');await p.waitForSelector('#shareSheet[open]');
      assert(!await p.isVisible('#dest'));assert(!await p.isVisible('#who'));
      await p.click('#useScreen');await p.selectOption('#quickQuality','720-30');
      if(await p.isChecked('#screenAudio'))await p.click('#screenAudio');
      await p.click('#primary');await p.waitForSelector('body[data-state=ready] #primary:enabled');
      await p.click('#primary');await p.waitForSelector('body[data-state=live] #voiceScreenBar');
    }
    async function watch(p,name){
      await p.click('#voiceGrid .voice-tile:has-text("'+name+'") .voice-watch');
      await p.waitForSelector('#watchSlot #voiceScreenBar');
      assert(!await p.isVisible('#relayNotice'));
      await p.waitForFunction(()=>{
        const v=fixture.film();
        return v?.videoWidth>0&&!v.paused&&v.currentTime>0&&fixture.calls().length>0;
      });
    }
    const progress=(p,check='opus')=>p.evaluate(async check=>{
      const v=fixture.film(),before=v.currentTime;
      const frames=await new Promise((resolve,reject)=>{
        const t=setTimeout(()=>reject(Error('video did not advance')),5500);
        v.requestVideoFrameCallback((t0,s0)=>{
          const frame=(t1,s1)=>{
            if(t1-t0<2000)return v.requestVideoFrameCallback(frame);
            clearTimeout(t);resolve((s1.presentedFrames-s0.presentedFrames)*1000/(t1-t0));
          };
          v.requestVideoFrameCallback(frame);
        });
      });
      return {fps:+frames.toFixed(1),advanced:v.currentTime>before,opus:await fixture[check]()};
    },check);
    await share(a);await watch(b,'Alpha');
    const parallel=await progress(b);
    assert(parallel.advanced&&parallel.opus);
    assert(!await a.isVisible('#audienceBtn.request'));
    assert(!await c.isVisible('.cover[data-op=join]'));
    console.log('720p30 synthetic in-call playback',parallel);
    step='stop sharing without closing the call or microphone';
    await a.click('#voiceScreenShare');
    await b.waitForSelector('#watchSlot',{state:'hidden'});
    await Promise.all([connected(a,1),connected(b,1)]);
    assert(await a.evaluate(()=>fixture.noise[0].track.readyState==='live'&&fixture.displays[0].readyState==='ended'));
    await a.click('#voiceHangup');
    await Promise.all([inactive(a),inactive(b),connected(a,0),connected(b,0)]);
    assert(await a.evaluate(()=>fixture.noise[0].track.readyState==='ended'));
    await Promise.all(guests.map(noNewContacts));
    step='create an open voice channel and join without an invitation';
    await a.click('#tabCast');await a.click('#createRoom');
    await a.fill('#roomName','Test Channel');await a.selectOption('#roomMode','voice');
    await a.selectOption('#access','open');await a.click('#saveRoom');
    await a.click('#owned [data-op=voiceRoom]');
    await b.click('#voiceChannels [data-op=voiceJoin]');
    await Promise.all([connected(a,1),connected(b,1),muted(a),muted(b)]);
    step='guest shares into the channel while the host watches';
    await b.click('#voiceMic');await waitAudio(a);
    await share(b);await watch(a,'Bravo');
    step='late join, same speaking track and automatic screen access';
    await c.click('#voiceChannels [data-op=voiceJoin]');
    await c.waitForSelector('#voiceGrid .voice-tile:has-text("Bravo") .voice-watch');
    await waitAudio(c);
    assert(await b.evaluate(()=>fixture.noise.length===1&&fixture.noise[0].track.readyState==='live'));
    step='two-way Opus and screen playback between guests who are not friends';
    await muted(c);await c.click('#voiceMic');
    const rememberPair=()=>Promise.all(guests.map(p=>waitAudio(p,'rememberPair')));
    const continues=()=>Promise.all(guests.map(p=>waitAudio(p,'continues')));
    await rememberPair();
    await watch(c,'Bravo');
    assert(!await b.isVisible('#audienceBtn.request'));
    await c.evaluate(()=>{
      const video=fixture.film(),stream=video.srcObject,track=stream.getVideoTracks()[0];
      fixture.watching={video,stream,track,time:video.currentTime};
    });
    step='creator leaves while both guests continue speaking and watching';
    await a.click('#voiceScreenHangup');
    await Promise.all([inactive(a),connected(a,0),a.waitForSelector('#watchSlot',{state:'hidden'}),continues()]);
    const guestVideo=await progress(c);
    assert(guestVideo.advanced&&guestVideo.opus);
    assert(await c.evaluate(()=>{
      const {video,stream,track,time}=fixture.watching;
      return video===fixture.film()&&stream===video.srcObject&&track===stream.getVideoTracks()[0]&&
        track.readyState==='live'&&video.currentTime>time;
    }));
    assert(await b.evaluate(()=>fixture.displays.length===1&&fixture.displays[0].readyState==='live'));
    await continues();
    console.log('Guest-to-guest 720p30 after creator left',guestVideo);
    // Alpha is a friend of both guests and would see a re-advertisement
    // from either successor. The original listing must also disappear.
    const listing='#voiceChannels [data-op=voiceJoin]';
    await Promise.all([a,b,c].map(p=>p.waitForSelector(listing,{state:'detached'})));
    step='stop the guest screen without ending the channel';
    await b.click('#voiceScreenShare');
    await c.waitForSelector('#watchSlot',{state:'hidden'});
    await Promise.all([connected(b,1),connected(c,1),continues()]);
    assert(await b.evaluate(()=>fixture.displays[0].readyState==='ended'));
    step='last participant stays in the channel and can invite friends';
    async function leaveChannel(){
      await c.click('#voiceHangup');
      await Promise.all([inactive(c),connected(c,0),connected(b,0),b.waitForSelector('#voiceGrid[data-count="1"]')]);
      await b.waitForSelector('#voiceInvite:enabled');
      assert(await b.evaluate(()=>fixture.pair.input.readyState==='live'));
      assert.equal(await a.locator(listing).count(),0);
      await b.click('#voiceHangup');await inactive(b);
      await Promise.all(guests.map(p=>p.waitForFunction(()=>fixture.noise.every(({track})=>track.readyState==='ended'))));
    }
    await leaveChannel();
    await Promise.all(guests.map(noNewContacts));
    step='standalone cinema admission and synthetic 720p60 playback';
    // Bravo saved Alpha at 200%. Chromium may report zero audioLevel and
    // totalAudioEnergy when a remote track is played through a Web Audio
    // gain stage. Verify live Opus packets and measure the actual post-
    // limiter signal feeding the playing sink in this case.
    await b.evaluate(()=>{
      const original=FrameVoiceAudio.prototype.applyVolume;
      const meters=new WeakMap();
      FrameVoiceAudio.prototype.applyVolume=function(p){
        original.call(this,p);
        if(!p.boost||meters.get(p.track)?.boost===p.boost)return;
        const analyser=this.context.createAnalyser();
        p.boost.limiter.connect(analyser);
        meters.set(p.track,{p,analyser,boost:p.boost});
      };
      fixture.amplifiedOpus=async()=>{
        const [pc]=fixture.calls();
        if(!pc)return false;
        const track=pc.getReceivers()[0].track,m=meters.get(track);
        if(!m||m.p.boost!==m.boost||track.muted||track.readyState!=='live')return false;
        const {audio}=m.p,{boost}=m;
        if(audio.muted||audio.paused||audio.volume<=0||!boost.track.enabled||
          audio.srcObject!==boost.out.stream||boost.gain.gain.value!==2)return false;
        const stats=await pc.getStats(),buf=new Float32Array(m.analyser.fftSize);
        m.analyser.getFloatTimeDomainData(buf);
        return buf.some(x=>Math.abs(x)>.05)&&[...stats.values()].some(x=>
          x.type==='inbound-rtp'&&x.kind==='audio'&&x.packetsReceived>=10&&
          x.totalSamplesReceived>0&&/^audio\/opus$/i.test(stats.get(x.codecId)?.mimeType));
      };
    });
    await a.click('#tabCast');await b.click('#tabCast');
    await a.evaluate(()=>fixture.fps=60);
    await a.click('#showDisplay');await a.click('#choices .choiceLine:has-text("Bravo")');
    await a.click('#whoNext');await a.click('#useScreen');await a.selectOption('#quickQuality','720-60');
    await a.click('#primary');await a.waitForSelector('body[data-state=ready] #primary:enabled');
    await a.click('#primary');await a.waitForSelector('body[data-state=live]');
    await b.click('.cover[data-op=join]');
    if(await b.isVisible('#relayNotice'))await b.click('#relayJoinAccept');
    assert(!await a.isVisible('#audienceBtn.request'));
    await b.waitForFunction(()=>fixture.film()?.currentTime>.5);
    const videoOnly=await progress(b);
    step='voice during standalone playback';
    await a.click('#tabCalls');await a.click('#voiceFriends button:has-text("Bravo")');
    await a.click('#voiceDial');await b.click('#voiceAccept');
    await Promise.all([connected(a,1),connected(b,1)]);
    await a.click('#voiceMic');await b.click('#voiceMic');
    await Promise.all([waitAudio(a),waitAudio(b,'amplifiedOpus')]);
    await a.click('#voiceMinimize');await b.click('#voiceMinimize');
    const withCall=await progress(b,'amplifiedOpus');
    assert(withCall.opus&&withCall.advanced&&videoOnly.advanced);
    await a.click('#voiceMiniHangup');await Promise.all([inactive(a),inactive(b)]);
    const afterCall=await progress(b);
    assert(afterCall.advanced&&!afterCall.opus);
    console.log('720p60 synthetic playback FPS', {videoOnly:videoOnly.fps,withCall:withCall.fps,afterCall:afterCall.fps});
    await a.click('#panic');await a.click('#finishLive');
    await b.waitForSelector('#watchSlot',{state:'hidden'});
    step='Bravo calls Alpha, who invites a friend unknown to Bravo';
    await Promise.all(guests.map(noNewContacts));
    await b.click('#friendList .friend-row:has-text("Alpha") [data-op=call]');
    await a.click('#voiceAccept');
    await Promise.all([connected(a,1),connected(b,1),muted(a),muted(b)]);
    let nextInvite=0;
    async function guestInvite(screen=false){
      // Respect the 2.5 s per-caller cooldown, including across calls.
      if(nextInvite>Date.now())await a.waitForTimeout(nextInvite-Date.now());
      await a.click(screen?'#voiceScreenInvite':'#voiceInvite');
      await a.click('#voiceFriends button:has-text("Charlie")');
      await a.click('#voiceDial');
      await c.waitForSelector('#voiceIncoming[open] .sheet-content h2:has-text("Alpha")');
      nextInvite=Date.now()+2600;
      await a.waitForSelector(screen?
        '#voiceScreenPeople .voice-person[title*="Вызываем"]:has-text("Charlie")':
        '#voiceGrid .voice-tile:has-text("Charlie") small:has-text("Вызываем")');
      assert.equal(await c.evaluate(()=>fixture.calls().length),0);
    }
    await guestInvite();
    step='Charlie declines, the invitation disappears and the private call remains';
    await c.click('#voiceDecline');
    await Promise.all([inactive(c),connected(a,1),connected(b,1),
      a.waitForSelector('#voiceGrid .voice-tile:has-text("Charlie")',{state:'detached'})]);
    step='Charlie accepts a repeated guest invitation and talks directly to Bravo';
    await guestInvite();await c.click('#voiceAccept');
    await Promise.all([a,b,c].map(p=>connected(p,2)));
    await Promise.all([a,b,c].map(muted));
    await Promise.all(guests.map(p=>p.click('#voiceMic')));
    await rememberPair();
    await a.click('#voiceHangup');
    await Promise.all([inactive(a),connected(a,0),continues()]);
    await c.click('#voiceHangup');
    await Promise.all([inactive(c),inactive(b),connected(c,0),connected(b,0)]);
    await Promise.all(guests.map(noNewContacts));

    step='Alpha joins a channel created by Bravo and watches his screen';
    await b.click('#tabCast');await b.click('#createRoom');
    await b.fill('#roomName','Bravo Channel');await b.selectOption('#roomMode','voice');
    await b.selectOption('#access','open');await b.click('#saveRoom');
    await b.click('#owned [data-op=voiceRoom]');
    await a.click(listing+':has-text("Bravo Channel")');
    await Promise.all([connected(a,1),connected(b,1)]);
    assert.equal(await c.locator(listing).count(),0);
    await share(b);await watch(a,'Bravo');
    step='Alpha invites Charlie from the screen sidebar during playback';
    await guestInvite(true);await c.click('#voiceAccept');
    await connected(c,2);await muted(c);await watch(c,'Bravo');
    const viewers=await Promise.all([a,c].map(p=>progress(p)));
    assert(viewers.every(result=>result.advanced));
    assert(!await b.isVisible('#audienceBtn.request'));
    await b.click('#voiceScreenShare');
    await Promise.all([a,c].map(p=>p.waitForSelector('#watchSlot',{state:'hidden'})));
    await Promise.all([a,b,c].map(p=>connected(p,2)));
    await c.click('#voiceHangup');
    await Promise.all([inactive(c),connected(a,1),connected(b,1)]);
    await a.click('#voiceHangup');
    await Promise.all([inactive(a),connected(b,0),b.waitForSelector('#voiceGrid[data-count="1"]')]);
    await b.click('#voiceHangup');await inactive(b);
    await a.waitForSelector(listing,{state:'detached'});
    await Promise.all(guests.map(noNewContacts));
    console.log('Guest invitations OK: decline, retry, direct Opus and in-channel screen invitations');
    if(process.env.FR_VOICE_DROP==='1'){
      step='abrupt loss of the creator in a fresh channel';
      await a.click('#tabCast');await a.click('#owned [data-op=voiceRoom]');
      await b.click(listing);await Promise.all([connected(a,1),connected(b,1)]);
      await c.click(listing);await Promise.all([a,b,c].map(p=>connected(p,2)));
      await Promise.all(guests.map(p=>p.click('#voiceMic')));
      await rememberPair();
      // Keep the creator offline through the grace period. A transient
      // disconnect alone now recovers the original three-member session.
      profiles.delete(await a.evaluate(()=>discovery.name));
      const dropped=await a.evaluate(()=>{
        discovery.view=async()=>{};
        let count=0;
        for(const pair of discovery.connections.values())for(const {dataChannel:dc} of Object.values(pair)){
          if(dc.readyState==='open'){dc.close();count++;}
        }
        return count;
      });
      assert(dropped>=2);
      await continues();
      await Promise.all(guests.map(p=>p.waitForSelector('#voiceGrid[data-count="2"]',{timeout:42000})));
      await continues();
      await leaveChannel();
      console.log('Guests retained their original Opus connection after discovery loss');
    }
    assert.deepEqual(errors,[]);
    console.log('Voice OK: decline, consent, Opus, volume, deafen, unlisted peers, guest screen, creator exit, channel survival and teardown');
  }catch(e){
    console.error('VoiceRoom failed at',step,errors);
    for(const [name,p] of pages)console.error(name,await p.evaluate(()=>({
      dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>d.id),
      stage:document.body.dataset.state,voice:document.getElementById('voiceError')?.textContent,
      calls:fixture.calls().length,inputs:fixture.noise.length
    })).catch(()=>null));
    throw e;
  }finally{server.close();await browser.close();}
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
