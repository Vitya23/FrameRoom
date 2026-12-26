'use strict';
// No browser, audio hardware, real clocks, profile or network.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const read=file=>fs.readFileSync(path.join(__dirname,'../app/lumo',file+'.js'),'utf8');
const src=read('sounds'),session=read('session');
const save=session.slice(session.indexOf('const appearance='),session.indexOf('function requests()'));
const ring=sid=>({incoming:{sid}});
const call=(sid,phase,peers,extra={})=>({
 self:{id:'self'},call:{sid,phase,owner:true,peers:peers.map(([id,phase='active'])=>({id,phase})),...extra}
});
function harness(restored,{blocked=false,missing=false}={}){
 const state={document:{hidden:true},host:{hidden:false},dialog:{},S:{dark:true},writes:[],played:[],errors:[],contexts:[],time:0};
 const controls={},listeners={},timers=new Map();let timerId=0;
 const schedule=(fn,delay)=>{timers.set(++timerId,{fn,at:state.time+delay});return timerId;};
 state.tick=ms=>{
  state.time+=ms;
  for(const [id,t] of timers)if(t.at<=state.time){timers.delete(id);t.fn();}
 };
 const element=()=>({style:{setProperty(){}},classList:{toggle(){}},setAttribute(){}});
 const $=q=>controls[q]??=element();
 const list=[$('preview')];
 state.change=v=>{
  const target={id:'uiSoundVolume',value:String(v)};
  assert.equal(state.soundInput(target),true);
  return ()=>listeners.change({target});
 };
 state.button=(action,value)=>state.soundAction(action,value,element());
 state.control=$;
 class Context{
  constructor(){
   state.contexts.push(this);this.currentTime=1;this.sampleRate=44100;this.destination={};
   this.state=blocked?'suspended':'running';
   this.wait=new Promise(resolve=>{this.run=()=>{this.state='running';resolve();};});
  }
  createGain(){
   this.output={gain:{setTargetAtTime(value){this.value=value;}},connect(){}};
   return this.output;
  }
  createBuffer(channels,size,rate){
   assert.equal(channels,1);assert.equal(rate,this.sampleRate);
   const samples=new Float32Array(size);
   return {getChannelData:()=>samples,duration:size/rate};
  }
  createBufferSource(){
   return {
    connect(){},disconnect(){this.disconnected=true;},
    start(){state.played.push(this);},
    stop(time){this.stopTime=time??0;}
   };
  }
  resume(){return this.wait;}
  close(){this.state='closed';return Promise.resolve();}
 }
 const create=new Function('env','window','restored','setTimeout','clearTimeout','listeners','$','$$',`
 'use strict';
 const {S,host,dialog,document}=env,root={},Date={now:()=>env.time},performance=Date;
 const listen=(node,event,fn)=>{listeners[event]=fn;};
 const api={savePreferences:v=>env.writes.push(JSON.parse(JSON.stringify(v)))};
 const present=(id,title,body)=>{S.dialog=id;env.form=body;};
 const icon=()=>'',ib=(id,symbol,label,kind)=>id+'-'+kind,act=(id,kind)=>id+'-'+kind;
 const toast=t=>env.errors.push(t);
 ${src}
 ${save}
 if(restored!==undefined)S.sounds=restored;
 return {soundVoice,soundMention,soundLeaveSelf,destroySounds,soundAction,soundInput};
 `);
 return Object.assign(state,create(state,missing?{}:{AudioContext:Context},restored,schedule,id=>timers.delete(id),listeners,$,()=>list));
}
async function test(){
 const cold=harness();
 cold.soundMention('old');cold.soundVoice(ring('restored'));cold.soundVoice(ring('restored'));
 cold.soundVoice({});cold.soundMention('old');
 assert.equal(cold.contexts.length,0);
 cold.soundVoice(null);cold.soundVoice(call('existing','active',[['alice']]));
 cold.soundVoice(call('existing','active',[['alice'],['self']]));
 assert.equal(cold.played.length,0);
 const s=harness(),v=s.soundVoice;
 v({});v({friends:[{id:'a',online:true}],channels:[{id:'other'}]});
 assert.equal(s.contexts.length,0);
 v(ring('a'));v(ring('a'));
 assert.equal(s.played.length,1);
 const incoming=s.played[0];assert(incoming.loop&&incoming.stopTime>1&&incoming.stopTime<=33);
 v(call('a','connecting',[['bob','connecting']],{owner:false}));
 assert(incoming.disconnected&&incoming.stopTime===0);
 v(call('a','active',[['bob']]));
 assert.equal(s.played.length,2);
 v(call('a','active',[['bob'],['carol','invited']]));
 v(call('a','connecting',[['bob','connecting']]));
 v(call('a','active',[['bob']]));
 assert.equal(s.played.length,2,'reconnect, invitation and decline are not membership changes');
 v(call('a','active',[['bob'],['carol']]));
 v(call('a','active',[['bob']]));
 assert.equal(s.played.length,4);
 s.soundLeaveSelf();v({});
 assert.equal(s.played.length,4,'own hang-up');
 v(call('b','outgoing',[['alice','invited']]));
 const outgoing=s.played.at(-1);
 assert(outgoing.loop&&outgoing.buffer.duration!==incoming.buffer.duration);
 v(call('b','connecting',[['alice','connecting']]));
 assert(outgoing.disconnected);
 v(call('b','active',[['alice']]));v({});
 assert.equal(s.played.length,7,'last peer leaves');
 v(call('room','active',[],{channel:true}));
 v(call('room','active',[['other','invited']],{channel:true}));
 assert.equal(s.played.length,7,'empty channel is not an outgoing call');
 v({...call('room','active',[['other']],{channel:true}),deaf:true});
 s.soundMention('muted');v({});
 assert.equal(s.played.length,7,'muted conversation');
 v(ring('x'));v({});assert(s.played.at(-1).disconnected);
 s.soundMention('new');s.soundMention('burst');s.tick(800);s.soundMention('new');
 assert.equal(s.played.length,9,'mentions are deduplicated and coalesced');
 assert.equal(s.contexts.length,1);
 for(const node of s.played){
  const wave=node.buffer.getChannelData(0);
  let peak=0;
  for(const n of wave)peak=Math.max(peak,Math.abs(n));
  assert(peak>.1&&peak<1);assert.equal(wave[0],0);assert.equal(wave.at(-1),0);
 }
 s.host.hidden=true;s.soundMention('classic');s.host.hidden=false;
 assert.equal(s.played.length,9);
 s.button('uiSounds');
 for(const kind of ['incoming','outgoing','join','leave','mention']){
  assert(s.form.includes('uiSoundToggle-'+kind));assert(s.form.includes('uiSoundPreview-'+kind));
  s.button('uiSoundPreview',kind);assert.equal(s.played.at(-1).loop,false);
 }
 assert.equal(s.played.length,14);
 s.change(35);const commit=s.change(48);
 assert.equal(s.writes.length,0);commit();
 assert.equal(s.writes.length,1);assert.equal(s.writes[0].sounds.volume,48);
 assert.equal(s.writes[0].dark,true);
 assert.equal(s.control('#uiSoundLevel').textContent,'48%');
 assert.equal(s.contexts[0].output.gain.value,.48**1.5);
 s.button('uiSoundToggle','incoming');
 v(ring('off'));v({});assert.equal(s.played.length,14);
 const restored=harness(s.writes.at(-1).sounds);
 restored.soundVoice({});restored.soundVoice(ring('off2'));
 assert.equal(restored.contexts.length,0);assert.equal(restored.S.sounds.volume,48);
 s.button('uiSoundToggle','incoming');v(ring('new'));
 s.button('uiSoundToggle','enabled');assert(s.played.at(-1).disconnected);
 s.button('uiSoundPreview','join');assert.equal(s.played.length,15);
 s.button('uiSoundToggle','enabled');v({});s.soundMention('more');
 s.played.at(-1).onended();s.tick(3000);assert.equal(s.contexts[0].state,'closed');
 v(ring('last'));const last=s.played.at(-1);s.destroySounds();
 assert(last.disconnected);assert.equal(s.contexts.at(-1).state,'closed');
 v(ring('stale'));s.soundMention('expired');assert.equal(s.played.at(-1),last);
 const late=harness({enabled:'yes',incoming:false,volume:125},{blocked:true});
 late.soundVoice({});assert.equal(late.S.sounds.volume,100);assert.equal(late.S.sounds.enabled,true);
 late.soundVoice(call('slow','outgoing',[['bob','invited']]));
 late.soundVoice({});late.soundMention('waiting');late.tick(1000);late.contexts[0].run();
 await Promise.resolve();
 assert.equal(late.played.length,0,'no delayed playback after dismissal or browser suspension');
 const none=harness(null,{missing:true});
 none.soundVoice({});none.soundVoice(ring('noaudio'));none.soundVoice({});
 assert.equal(none.errors.length,0);
 none.button('uiSounds');none.button('uiSoundPreview','join');
 assert.equal(none.errors.length,1);
 console.log('Lumo sounds OK: isolated Web Audio, startup, calls, roster changes, mentions, mute, settings and cleanup.');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
