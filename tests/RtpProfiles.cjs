// No hardware, capture or network required. One simulated RTCP statistics
// sample per call, with the same state reset as the stream panel.
'use strict';
const assert=require('node:assert/strict');
global.window={};
require('../app/stream/room-media.js');
const {videoProfile,videoLoad,videoHint,adaptVideo,setVideo,matchesVideo,fixed}=window.FrameMedia;
const games={mode:'games',height:1440,width:2560,fps:60,kbits:22000};
const movies={...games,mode:'movies',fps:30,kbits:14000};
for(const profile of [games,movies]){
  let previous=Infinity;
  for(let i=0;i<=4;i++){
    const enc=videoProfile(profile,i);
    assert.equal(enc.maxFramerate,profile.fps);
    assert.equal(enc.scaleResolutionDownBy,1440/[1440,1440,1080,900,720][i]);
    assert(enc.maxBitrate<previous&&enc.maxBitrate>0);
    assert.equal(videoProfile(profile,i,2000000).maxBitrate,i===0?2000000:1700000);
    previous=enc.maxBitrate;
  }
}
assert.equal(videoHint(true,60,games.mode),'motion');
assert.equal(videoHint(true,30,movies.mode),'detail');
function simulate(profile,initial=0){
  const peer={level:initial,bad:0,good:0};
  const last={id:'stream',packetsSent:140,totalPacketSendDelay:1,timestamp:1000,framesEncoded:114};
  return ({wait=.006,loss=0,input=profile.fps,encoded=input,reason='none',rtt=.05,pair='route'}={})=>{
    const video={...last,timestamp:2000,packetsSent:240,totalPacketSendDelay:1+100*wait,
      qualityLimitationReason:reason,transportId:'ice',framesEncoded:last.framesEncoded+encoded};
    const load=videoLoad(video,last,{framesPerSecond:input},profile.fps);
    const report=[{type:'transport',id:'ice',selectedCandidatePairId:pair},
      {type:'candidate-pair',id:'old',nominated:true,state:'succeeded',currentRoundTripTime:.8},
      {type:'candidate-pair',id:pair,currentRoundTripTime:rtt}];
    const next=adaptVideo({profile,peer,last,video,load,remote:{fractionLost:loss},report});
    if(next!==peer.level){peer.level=next;peer.bad=peer.good=0;}
    return next;
  };
}
const a=simulate(games),b=simulate(games);
for(let i=0;i<6;i++)assert.equal(a({input:24,encoded:24}),0);
assert.equal(a({encoded:40}),0);
assert.equal(a(),0);
assert.equal(a({encoded:40}),0);
assert.equal(a({encoded:39}),1);
assert.equal(a({wait:.18}),2);
assert.equal(a({loss:.14}),3);
assert.equal(a({encoded:0}),4);
assert.equal(a({encoded:0}),4);
assert.equal(b(),0);
for(let i=0;i<7;i++)assert.equal(a(),4);
assert.equal(a(),3);
for(let i=0;i<8;i++)assert.equal(b({rtt:.2}),0);
const stable=simulate(movies);
for(let i=0;i<5;i++)assert.equal(stable({input:24,rtt:.24,wait:.02}),0);
assert.equal(stable({rtt:.38,wait:.022}),0);
assert.equal(stable({rtt:.39,wait:.022}),1);
assert.equal(stable({rtt:.55,wait:.02,pair:'new'}),1);
assert.equal(stable({rtt:.55,wait:.02,pair:'new'}),1);
assert.equal(simulate({...games,mode:'manual'})({encoded:0}),0);
async function checkSender(){
  let params={encodings:[{active:true}]},writes=0;
  const sender={track:{readyState:'live'},getParameters:()=>structuredClone(params),
    async setParameters(next){params=next;writes++;}};
  const enc=videoProfile(games,0);
  assert.equal(await setVideo(sender,enc,true,games.mode),fixed);
  assert.equal(sender.track.contentHint,'motion');
  await setVideo(sender,enc,true,games.mode);
  assert.equal(writes,1);
  const movie=videoProfile(movies,0);
  await setVideo(sender,movie,true,movies.mode);
  assert.equal(sender.track.contentHint,'detail');
  assert(matchesVideo(sender,movie,true,movies.mode));
  await setVideo(sender,movie,true,'manual');
  assert(matchesVideo(sender,movie,true));
  assert.equal(params.degradationPreference,'maintain-framerate');
  const manual=videoProfile({...games,mode:'manual'},0);
  await setVideo(sender,manual,false,'manual');
  assert(matchesVideo(sender,manual,false));
}
// Exercise both sides of the same offer without enabling network access.
async function negotiation(){
  const caps={codecs:['VP8','H264','rtx','H265','ulpfec'].map(codec=>
    ({mimeType:'video/'+codec,...(codec==='H264'?{sdpFmtpLine:'packetization-mode=1'}:{})}))};
  const hevc={supported:true,smooth:true,powerEfficient:true};
  let encode,decode;
  Object.defineProperty(global,'navigator',{configurable:true,value:{mediaCapabilities:{
    encodingInfo:async()=>encode,decodingInfo:async()=>decode
  }}});
  global.RTCRtpReceiver=global.RTCRtpSender={getCapabilities:()=>caps};
  global.RTCPeerConnection=class{
    constructor(configuration){this.configuration=configuration;this.tx=[];}
    addTransceiver(track,{sendEncodings}){
      let params={encodings:sendEncodings};
      const tx={receiver:{track},sender:{track,getParameters:()=>structuredClone(params),
        async setParameters(p){params=p;}},setCodecPreferences(list){this.preferred=list.map(c=>c.mimeType);}};
      this.tx.push(tx);return tx;
    }
    async createOffer(){return {type:'offer',sdp:'test'};}
    async createAnswer(){return {type:'answer',sdp:'test'};}
    async setLocalDescription(d){this.localDescription=d;}
    async setRemoteDescription(d){this.remote=d;this.addTransceiver({kind:'video'},{sendEncodings:[]});}
    getTransceivers(){return this.tx;}
    close(){}
  };
  for(const [mode,tx,rx,first,last] of [
    ['games',hevc,hevc,'video/H265','video/H265'],
    ['movies',hevc,{...hevc,powerEfficient:false},'video/H265','video/H264'],
    ['games',{...hevc,smooth:false},hevc,'video/H264','video/H264'],
    ['games',undefined,undefined,'video/H264','video/H264'],
    ['manual',hevc,hevc,'video/H264','video/H264']
  ]){
    encode=tx;decode=rx;
    const profile={...(mode==='movies'?movies:games),mode};
    const host=new window.FrameMedia.Publisher({profile});
    let signal;
    const configuration={iceServers:[],iceTransportPolicy:'relay'};
    const viewer=new window.FrameMedia.Viewer('host',{configuration,send:()=>true,relay:true});
    try{
      await host.publish({getTracks:()=>[{kind:'video',readyState:'live'}]},
        {media:{video:videoProfile(profile,0)}});
      await host.admit('guest',{configuration,send:m=>{signal=m;return true;},relay:true});
      const sending=host.connections.get('guest').publisher,receiving=viewer.connections.get('host').viewer;
      await receiving.apply(signal);
      const audio='m=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=fmtp:111 minptime=10\r\n';
      const video='m=video 9 UDP/TLS/RTP/SAVPF 98 99\r\na=rtpmap:98 H264/90000\r\na=fmtp:98 packetization-mode=1\r\na=rtpmap:99 rtx/90000\r\na=fmtp:99 apt=98\r\n';
      await sending.apply({description:{type:'answer',sdp:audio+video}});
      assert.equal(sending.pc.remote.sdp,mode==='games'?
        audio+video.replace('mode=1','mode=1;x-google-start-bitrate=12000'):audio+video);
      for(const [entry,expected] of [[sending,first],[receiving,last]]){
        const order=entry.pc.tx[0].preferred;
        assert.equal(order[0],expected);
        assert.equal(order.length,caps.codecs.length);
        assert(order.includes('video/rtx')&&order.includes('video/ulpfec'));
        assert.equal(entry.pc.configuration.iceTransportPolicy,'relay');
      }
    }finally{await host.disconnect();await viewer.disconnect();}
  }
}
checkSender().then(negotiation).then(()=>console.log('RTP profiles, HEVC negotiation, fallback, per-viewer pressure, recovery and TURN OK'))
  .catch(error=>{console.error(error);process.exitCode=1;});
