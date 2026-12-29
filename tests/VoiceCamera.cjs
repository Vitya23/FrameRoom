// No permissions, hardware, network or browser. Exercise Lumo's local
// confirmation boundary with delayed fake camera requests and real handlers.
'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const src=fs.readFileSync(require.resolve('../app/lumo/voice.js'),'utf8');
const logs=fs.readFileSync(require.resolve('../app/lumo/calls.js'),'utf8');
const A='a'.repeat(32),B='b'.repeat(32);
const self={id:0,uid:A,name:'A'},friend={id:1,uid:B,name:'B',online:true,friend:true};
const rooms={dm1:{name:'B',kind:'direct',people:[1],dm:1}};
const S={room:'dm1',call:null,selected:new Set()};
let history=[],el,confirm;
const dialog={open:false},requests=[],effects=[];
const controls={
  camera(stream,sid){effects.push({stream,sid});return true;},
  call(ids,name,video){effects.push({video,uid:ids[0]});run("voiceModel.call={sid:'live'}");return true;},
  accept(){effects.push('accept');run("voiceModel.call={sid:'ring'}");return true;},
  decline(){effects.push('decline');},
  mic(on){effects.push({mic:on});}
};
const page={
  meshOnly:false,soundVoice(){},soundLeaveSelf(){},listen(){},document:{},window:{},
  S,people:[self,friend],rooms,friends:[1],byUid:new Map([[A,0],[B,1]]),SELF:0,dialog,
  signal:{aborted:false},online:i=>i===1,personIndex:()=>1,chatAddress:()=>'',dm:()=>S.room,
  api:{voice:()=>({}),log:()=>history,saveLog:data=>{history=data;}},
  backgroundDelivery:{canCheck:()=>false},
  act:()=>'',icon:()=>'',ava:()=>'',esc:String,threadImage:()=>'',ib:()=>'',toast:()=>{},
  present(key){
    S.dialog=key;dialog.open=true;
    if(el)el.isConnected=false;
    el={isConnected:true,play:async()=>{},videoWidth:640};confirm={disabled:true};
  },
  dismiss(){run('voiceDismiss()');S.dialog=null;dialog.open=false;},
  $(selector){return selector==='[data-local-camera]'?el:selector==='[data-camera-confirm]'?confirm:null;},
  navigator:{mediaDevices:{
    getUserMedia(options){
      assert.equal(options.audio,false);
      assert(options.video.frameRate.max<=24);
      return new Promise((resolve,reject)=>requests.push({resolve,reject}));
    },
    enumerateDevices:async()=>[]
  }},
  controls
};
const context=vm.createContext(page);
function run(body){return vm.runInContext(body,context);}
function trackStream(){
  const track={kind:'video',readyState:'live',stop(){this.readyState='ended';}};
  return {track,getTracks:()=>[track],getVideoTracks:()=>[track]};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function main(){
  run(src+'\n'+logs+'\nvoiceActions=controls;voiceModel={call:null,incoming:null};');
  assert.equal(requests.length,0);
  run("requestCall('dm1',true)");
  assert.equal(requests.length,1);
  run('dismiss()');
  const stale=trackStream();
  requests.shift().resolve(stale);await tick();
  assert.equal(stale.track.readyState,'ended');
  assert.equal(effects.length,0);
  run("requestCall('dm1',true)");
  const local=trackStream();
  requests.shift().resolve(local);await tick();
  assert.equal(el.srcObject,local);
  assert(el.muted);
  run('voiceConfirm()');assert.equal(effects.length,0);
  el.onloadeddata();assert(!confirm.disabled);
  run("voiceAction('startVideo')");
  assert.equal(el.srcObject,null);
  assert.deepEqual(effects.splice(0),[{video:true,uid:B},{mic:true},{stream:local,sid:'live'}]);
  // Incoming video is passive until the recipient independently opts in.
  run("voiceModel={call:null,incoming:{sid:'ring',name:'B',video:true}};dialPreview('dm1','in',voiceModel.incoming)");
  assert.equal(requests.length,0);
  run("voiceAction('accept')");
  assert.deepEqual(effects.splice(0),['accept',{mic:true}]);
  // A muted preview also applies to the Android notification action.
  run("window.frameRoomAndroid=true;voiceModel={call:null,incoming:{sid:'ring',name:'B'}};dialPreview('dm1','in',voiceModel.incoming);voiceAction('previewMic')");
  run("phoneCallAction('stale','answer')");
  assert.equal(effects.length,0);
  run("phoneCallAction('ring','answer')");
  assert.deepEqual(effects.splice(0),['accept']);assert.equal(S.initialMute,true);
  run("voiceModel={call:null,incoming:null};requestCall('dm1')");
  assert.deepEqual(effects.splice(0),[{video:false,uid:B}]);
  run("voiceModel={call:null,incoming:{sid:'ring',name:'B'}};dialPreview('dm1','in',voiceModel.incoming);voiceAction('previewMic');phoneCallAction('ring','answer')");
  assert.deepEqual(effects.splice(0),['accept',{mic:true}]);assert.equal(S.initialMute,false);
  run("dialPreview('dm1','current');voiceAction('previewCam')");
  const disabled=trackStream();requests.shift().resolve(disabled);await tick();
  assert.equal(disabled.track.readyState,'ended');
  run("voiceAction('previewCam')");
  const denied=Error();denied.name='NotAllowedError';
  requests.shift().reject(denied);await tick();
  assert.match(run('voicePreview.message'),/^Нет доступа к камере\./);
  assert.equal(requests.length,0,'A denial must not start another camera request automatically');
  run("voiceAction('previewCam')");
  const next=trackStream();requests.shift().resolve(next);await tick();
  el.onloadeddata();
  run("voiceModel.call.sid='other';voiceConfirm();dismiss()");
  assert.equal(next.track.readyState,'ended');assert.equal(effects.length,0);
  // No local room index, avatar, track or device in the history.
  run("recordCall({key:'dm1',video:true,type:'missed'})");
  assert.deepEqual(Object.keys(history[0]).sort(),['address','at','seconds','type','uid','video']);
  assert.equal(history[0].uid,B);assert.equal(run('voiceHistory()[0].key'),'dm1');
  run("recordCall({key:'dm1',video:true,type:'out'})");
  assert.equal(history[0].type,'cancelled','Ringing stopped before an answer');
  run("recordCall({key:'dm1',video:true,type:'out',answered:true})");
  assert.equal(history[0].type,'out','An accepted call must not be marked cancelled during setup');
  assert.equal(history[0].seconds,0,'No invented media duration during setup');
  run("recordCall({key:'dm1',video:true,type:'out',answered:true,start:Date.now()})");
  assert.equal(history[0].seconds,1,'Short established calls show at least one second');
  run("dialPreview('dm1','current');voiceDispose()");
  const late=trackStream();requests.shift().resolve(late);await tick();
  assert.equal(late.track.readyState,'ended');assert.equal(effects.length,0);
  console.log('Voice camera UI OK: local preview, opt-in, rejection, late permissions, journal and cleanup');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
