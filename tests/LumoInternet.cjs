'use strict';
// Opt-in network check. Two ephemeral profiles on this machine. Only
// generated audio/video and a fixed test string; no saved profiles.
const assert=require('node:assert/strict');
const {openClients}=require('./ClientHarness.cjs');
async function run(){
 if(process.env.FR_TEST_INTERNET!=='1')throw Error('Set FR_TEST_INTERNET=1 to contact the production signalling and TURN services');
 const {browser,participant,errors,server}=await openClients(true,true);
 let step='startup';
 const click=(p,a,selector='')=>p.locator('#frameLumo '+selector+'[data-do="'+a+'"]:visible').first().click();
 const friends=p=>p.click('#frameLumo .navlist [data-val=friends]');
 const create=async name=>{
  const p=await participant(name);p.setDefaultTimeout(22000);
  await click(p,'setup');await p.fill('#nickname',name);await click(p,'saveIdentity');
  await p.waitForSelector('#frameLumo .my-face .online');return p;
 };
 try{
  step='VDO signalling';
  const [a,b]=await Promise.all(['TestOne','TestTwo'].map(create));
  console.log('Two test profiles online via VDO');
  step='contact request via relay';await Promise.all([friends(a),friends(b)]);
  await a.click('#frameLumo [data-val=sent]');
  await click(b,'addfriend');await b.fill('#newName',await a.textContent('#codeText'));await click(b,'saveName');
  await click(a,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(a);await Promise.all([a,b].map(p=>p.click('#frameLumo [data-val=all]')));
  await Promise.all([a,b].map(p=>click(p,'dm','.friend-row ')));
  step='chat receipt';await a.fill('#compose','FrameRoom connectivity test');await a.press('#compose','Enter');
  await b.waitForSelector('#frameLumo .entry:has-text("FrameRoom connectivity test")');
  await a.waitForSelector('#frameLumo .msg-state.read');
  console.log('Chat delivered and read');
  step='synthetic video and audio';
  await click(a,'video','.topbar ');await click(a,'startVideo');await click(b,'accept');
  await click(b,'mic','.dock ');
  const validate=async(p,kind)=>{
   // Follow the decoded RTP stream to its own negotiated transport and
   // selected candidate pair. A connected signalling data channel is not
   // evidence that the media itself went over a protected relay path.
   const received=kind=>p.evaluate(async kind=>{
    for(const pc of fixture.pcs){
     if(pc.connectionState!=='connected'||pc.getConfiguration().iceTransportPolicy!=='relay')continue;
     const stats=await pc.getStats();
     for(const s of stats.values()){
      if(s.type!=='inbound-rtp'||s.kind!==kind||!(s.packetsReceived>0))continue;
      if(kind==='video'?!(s.framesDecoded>3):!(s.totalAudioEnergy>0&&/^audio\/opus$/i.test(stats.get(s.codecId)?.mimeType)))continue;
      const transport=stats.get(s.transportId);
      if(transport?.type!=='transport'||transport.dtlsState!=='connected'||
         typeof transport.srtpCipher!=='string'||!transport.srtpCipher.trim())continue;
      const pair=stats.get(transport.selectedCandidatePairId);
      if(pair?.type==='candidate-pair'&&pair.state==='succeeded'&&
         stats.get(pair.localCandidateId)?.candidateType==='relay')return true;
     }
    }
    return false;
   },kind);
   const deadline=Date.now()+20000;
   do{
    if(await received(kind))return;
    await p.waitForTimeout(200);
   }while(Date.now()<deadline);
   throw Error('Protected relay media did not arrive');
  };
  await Promise.all([validate(a,'audio'),validate(b,'video')]);
  console.log('Decoded synthetic video and Opus on selected TURN pairs with connected DTLS and negotiated SRTP');
  await click(b,'leave','.dock ');assert.equal(errors.length,0);
 }catch(e){throw Error(step+' failed ('+e.name+')');}
 finally{server.close();await browser.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
