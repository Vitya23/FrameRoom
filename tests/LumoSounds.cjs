'use strict';
// No browser, audio hardware, real clocks, profile or network.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const read=file=>fs.readFileSync(path.join(__dirname,'../app/lumo',file+'.js'),'utf8');
const src=read('sound-editor')+'\n'+read('sounds'),session=read('session');
const save=session.slice(session.indexOf('const appearance='),session.indexOf('function requests()'));
const ring=sid=>({incoming:{sid}});
const call=(sid,phase,peers,extra={})=>({
 self:{id:'self'},call:{sid,phase,owner:true,peers:peers.map(([id,phase='active'])=>({id,phase})),...extra}
});
function harness(restored,{blocked=false,missing=false}={}){
 const state={document:{hidden:true},host:{hidden:false},dialog:{},S:{dark:true},writes:[],played:[],errors:[],contexts:[],time:0};
 state.muted=new Set();state.mutedGroups=new Set();
 const controls={},listeners={},timers=new Map();let timerId=0;
 const schedule=(fn,delay)=>{timers.set(++timerId,{fn,at:state.time+delay});return timerId;};
 state.tick=ms=>{
  state.time+=ms;
  for(const [id,t] of timers)if(t.at<=state.time){timers.delete(id);t.fn();}
 };
 const element=()=>({style:{setProperty(){}},classList:{toggle(){}},setAttribute(){}});
 const $=q=>q==='.phBar,.doc>.row'?null:controls[q]??=element();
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
 const SELF=0,people=[{presence:'online'}];
 const rooms={games:{g:0,kind:'voice'},gamesText:{g:0,kind:'text'},films:{g:1,kind:'voice'},dm:{kind:'direct'}};
 const chatLookup=remote=>({'room-a':'games','room-b':'films','room-c':'gamesText'})[remote]||'';
 const chatStore={alertsMuted:k=>rooms[k]?.g!=null&&(env.muted.has(k)||env.mutedGroups.has(rooms[k].g))};
 const listen=(node,event,fn)=>{listeners[event]=fn;};
 const api={savePreferences:v=>env.writes.push(JSON.parse(JSON.stringify(v)))};
 const present=(id,title,body)=>{S.dialog=id;env.form=body;};
 const icon=()=>'',frIcon=icon,ib=(id,symbol,label,kind)=>id+'-'+kind,act=(id,kind)=>id+'-'+kind;
 const toast=t=>env.errors.push(t);
 ${src}
 ${save}
 if(restored!==undefined)S.sounds=restored;
 return {soundVoice,soundMention,soundChannelMessage,soundLeaveSelf,destroySounds,soundAction,soundInput,soundPresence,
  presence:value=>{people[SELF].presence=value;soundPresence();}};
 `);
 return Object.assign(state,create(state,missing?{}:{AudioContext:Context},restored,schedule,id=>timers.delete(id),listeners,$,()=>list));
}
async function channelSignals(){
 const s=harness({volume:40,join:false});
 const send=s.soundChannelMessage,ping=s.soundMention;
 send('restored');s.soundVoice({});send('restored');s.tick(200);
 assert.equal(s.contexts.length,0,'history is silent');
 assert.equal(s.S.sounds.message,true,'old preferences get the new default');
 assert.equal(s.S.sounds.join,false);
 send('one');send('one');send('two');s.tick(100);
 assert.equal(s.played.length,1);
 const first=s.played[0];
 assert(!first.loop&&first.buffer.duration<.12);
 const peak=node=>node.buffer.getChannelData(0).reduce((m,n)=>Math.max(m,Math.abs(n)),0);
 assert(peak(first)>.01&&peak(first)<.25);
 assert.equal(first.buffer.getChannelData(0)[0],0);
 assert.equal(Math.abs(first.buffer.getChannelData(0).at(-1)),0);
 send('burst');s.tick(120);
 assert.equal(s.played.length,1,'ordinary messages are coalesced');
 ping('urgent');assert(first.disconnected);
 assert.equal(s.played.length,2,'message rate limit does not mask an urgent mention');
 assert(peak(first)<peak(s.played.at(-1)));
 send('after');s.tick(600);assert.equal(s.played.length,2);
 s.tick(1500);send('urgent');ping('one');s.tick(150);
 assert.equal(s.played.length,2,'one ID is shared by both hooks');
 send('same');ping('same');s.tick(150);
 assert.equal(s.played.length,3);assert(s.played.at(-1).buffer.duration>.2);
 s.tick(1500);send('regular');send('priority');ping('priority');s.tick(150);
 assert.equal(s.played.length,4,'one mention wins the delivery batch');
 assert(s.played.at(-1).buffer.duration>.2);
 s.tick(1500);send('pending');s.presence('dnd');s.presence('online');s.tick(150);
 assert.equal(s.played.length,4,'DND cancels the queued tap');
 send('active');s.tick(150);s.presence('dnd');
 assert(s.played.at(-1).disconnected);
 s.tick(1500);send('quiet');s.tick(150);s.presence('online');
 s.soundVoice({deaf:true});send('deaf');s.tick(150);s.soundVoice({});
 assert.equal(s.played.length,5);
 send('toggle');s.button('uiSounds');
 assert(s.form.includes('uiSoundToggle-message')&&s.form.includes('uiSoundPreview-message'));
 for(const id of ['event','mute','sound','play','save','file','from','to'])assert(s.form.includes('V11.'+id));
 assert(s.form.includes('Сообщение в канале'));
 s.button('uiSoundToggle','message');s.tick(150);
 assert.equal(s.played.length,5,'toggle cancels a pending tap');
 assert.equal(s.writes.at(-1).sounds.message,false);
 const saved=harness(s.writes.at(-1).sounds);
 saved.soundVoice({});saved.soundChannelMessage('muted');saved.tick(200);
 assert.equal(saved.contexts.length,0);
 saved.soundMention('allowed');assert.equal(saved.played.length,1);
 saved.destroySounds();
 s.button('uiSoundPreview','message');
 assert.equal(s.played.at(-1).buffer.duration,first.buffer.duration);
 assert.equal(s.played.length,6,'an explicit preview does not change saved preferences');
 s.button('uiSoundToggle','message');send('closing');s.destroySounds();s.tick(200);
 assert.equal(s.played.length,6);
 const late=harness(undefined,{blocked:true});
 late.soundVoice({});late.soundChannelMessage('pending');late.tick(150);
 late.soundMention('winner');late.contexts[0].run();await Promise.resolve();
 assert.equal(late.played.length,1);assert(late.played[0].buffer.duration>.2);
 late.destroySounds();
}
async function channelMute(){
 const s=harness(),v=s.soundVoice;
 const roster=(...ids)=>call('v','active',ids.map(id=>[id]),{channel:true,roomKey:'room-a'});
 s.S.room='films';s.muted.add('games');
 v({});v(roster());v(roster('a'));v(roster());
 assert.equal(s.contexts.length,0,'resolve a muted channel before the UI has assigned S.call');
 s.S.call={sid:'v',key:'games',channel:true};
 v(roster('a'));s.muted.clear();v(roster('a'));
 assert.equal(s.played.length,0,'unmuting does not announce the existing roster');
 v(roster('a','b'));assert.equal(s.played.length,1);
 s.mutedGroups.add(0);s.soundPresence();assert(s.played[0].disconnected);
 v(roster('a'));v(roster('a','c'));
 assert.equal(s.played.length,1,'group mute silences joins and departures');
 s.mutedGroups.clear();s.muted.add('films');v(roster('a'));
 assert.equal(s.played.length,2,'browsing a muted channel does not silence the current voice channel');
 s.muted.add('games');s.S.call=null;v({});
 assert.equal(s.played.length,2,'remember the channel on the final remote departure');
 v({incoming:{sid:'invite',channel:true,roomKey:'room-a'}});v({});
 assert.equal(s.played.length,2,'muted voice channel invitation');
 v(ring('private'));assert.equal(s.played.length,3);assert(s.played.at(-1).loop);
 v(call('private','connecting',[['friend','connecting']]));
 v(call('private','active',[['friend']]));
 assert.equal(s.played.length,4,'private call is independent of the selected channel');
 v({});assert.equal(s.played.length,5,'private call departure');
 s.S.call={sid:'x',key:'games',channel:true};
 v(call('x','active',[],{channel:true}));
 v(call('x','active',[['a']],{channel:true}));v({});
 assert.equal(s.played.length,5,'local room key alone identifies a muted voice channel');
 s.S.call=null;s.mutedGroups.add(0);s.button('uiSounds');
 s.button('uiSoundPreview','join');s.soundPresence();
 assert.equal(s.played.length,6);assert(!s.played.at(-1).disconnected);
 s.destroySounds();

 const m=harness();m.soundVoice({});
 m.soundChannelMessage('first','gamesText');m.mutedGroups.add(0);m.tick(100);
 m.soundMention('quiet','games');assert.equal(m.played.length,0,'recheck group mute before playback');
 m.mutedGroups.clear();m.soundChannelMessage('second','games');m.muted.add('games');m.tick(100);
 assert.equal(m.played.length,0,'recheck individual mute before playback');
 m.muted.clear();m.soundChannelMessage('third','games');m.soundChannelMessage('fourth','films');
 m.mutedGroups.add(0);m.soundPresence();m.tick(100);
 assert.equal(m.played.length,1,'a batch may contain a different, unmuted group');
 m.soundMention('dm');assert.equal(m.played.length,2,'direct mention still sounds');
 m.destroySounds();

 const delayed=harness(undefined,{blocked:true});
 delayed.soundVoice({});delayed.soundVoice(roster());delayed.soundVoice(roster('a'));
 delayed.soundMention('late','gamesText');delayed.mutedGroups.add(0);
 delayed.contexts[0].run();await Promise.resolve();
 assert.equal(delayed.played.length,0,'a resumed context rechecks both voice and text channels');
 delayed.destroySounds();
}
async function test(){
 await channelMute();
 await channelSignals();
 const quiet=harness();
 quiet.soundVoice({});quiet.soundVoice(ring('first'));
 assert.equal(quiet.played.length,1);
 quiet.presence('dnd');assert(quiet.played[0].disconnected);
 quiet.soundVoice({});quiet.soundVoice(ring('second'));quiet.soundMention('quiet');
 quiet.soundVoice(call('second','active',[['alice']]));
 quiet.soundVoice({});
 assert.equal(quiet.played.length,1,'DND suppresses automatic rings, mentions and membership sounds');
 quiet.presence('online');quiet.soundMention('quiet');assert.equal(quiet.played.length,1);
 quiet.soundMention('new');assert.equal(quiet.played.length,2);
 quiet.destroySounds();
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
 const beforeRing=s.played.length;
 const pending=call('b','outgoing',[['alice','invited']],{personal:true});
 v(pending);assert.equal(s.played.length,beforeRing,'Only an authenticated ringing reply can start the tone');
 pending.call.peers[0].ringing=true;v(pending);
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
 console.log('Lumo sounds OK: isolated Web Audio, startup, calls, roster changes, group/channel mute, channel messages, mention priority, settings and cleanup.');
}
test().catch(error=>{console.error(error);process.exitCode=1;});
