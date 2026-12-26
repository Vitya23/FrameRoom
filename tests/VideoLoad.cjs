// No browser needed. A 24 fps movie isn't a 60 fps encoder stall.
const assert=require('node:assert/strict');
global.window={};
require('../app/stream/room-media.js');
const {videoLoad,videoHint,videoProfile,recentLow}=window.FrameMedia;
const prev={id:'video',timestamp:1000,framesEncoded:55};
const load=(fps,input,selected=60)=>videoLoad({...prev,timestamp:2000,framesEncoded:55+fps},
  prev,{framesPerSecond:input},selected);
assert.equal(videoHint(false,60),'motion');
assert.equal(videoHint(false,30),'detail');
assert.equal(videoHint(true,30),'motion');
assert.equal(load(24,24).slow,false);
assert.equal(load(3,3).stalled,false);
assert.equal(load(3,58).stalled,true);
assert.equal(load(0,58).stalled,true);
assert.equal(load(0,0).slow,false);
assert.equal(load(3,undefined).stalled,false);
assert.equal(load(26,58,30).slow,false);
assert.equal(load(30,58).struggling,true);
assert.equal(load(30,30).struggling,false);
assert.equal(load(30,undefined).struggling,false);
for(const height of [720,1080,1440]){
  for(const fps of [30,60]){
    const selected={height,fps,kbits:height===1440?22000:14000};
    let prev=videoProfile(selected,0,10e6);
    assert.deepEqual(prev,{maxBitrate:10e6,maxFramerate:fps,scaleResolutionDownBy:1});
    for(let i=1;i<=(fps===60?4:3);i++){
      const next=videoProfile(selected,i,10e6);
      assert(next.maxBitrate<=prev.maxBitrate&&next.maxBitrate>0);
      assert(next.scaleResolutionDownBy>=prev.scaleResolutionDownBy);
      assert(next.maxFramerate<=prev.maxFramerate);
      if(i<=2)assert.equal(next.maxFramerate,fps);
      prev=next;
    }
    assert.equal(prev.maxFramerate,24);
  }
}
const samples=[];
recentLow(samples,0,{fps:52,received:55});
recentLow(samples,1000,{fps:33,received:31});
assert.equal(recentLow(samples,2400,{fps:51,received:50}).received,31);
assert.equal(recentLow(samples,31500,{fps:54,received:53}).received,50);
assert.equal(recentLow(samples,64000,{fps:'—'}),null);
assert.equal(load(-5,58),null);
assert.equal(videoLoad(prev,prev,{},60),null);
assert.equal(videoLoad({...prev,id:'other',timestamp:2000},prev,{},60),null);
console.log('Motion, adaptation stages, static input, movies, encoder stalls, rolling minimum and counter resets OK');
