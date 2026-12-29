// PCM clips are local to the unlocked profile. The original file is never saved.
const cueRate=24000, cueNames=['Мягкий','Стекло','Капля'],cueChoices=new Map();
const cueLimit=kind=>kind==='incoming'||kind==='outgoing'?20:kind==='leave'||kind==='join'?2:3;
const cueSeconds=t=>Number(t.toFixed(2)).toLocaleString('ru-RU')+' с';
const cueLabel=c=>c?.samples?'Свой звук · '+cueSeconds(c.samples.length/cueRate):cueNames[c?.style||0];
async function loadSoundChoices(){
 await Promise.all(['incoming','outgoing','direct','message','mention','join','leave'].map(async kind=>{
  try{
   const bytes=await chatStore.localCue(kind);
   if(!bytes||signal.aborted)return;
   if(bytes.length===1&&[1,2].includes(bytes[0]))cueChoices.set(kind,{style:bytes[0]});
   else if(bytes[0]===3&&bytes[1]===1&&!(bytes.length%2)&&bytes.length>=2+cueRate/5&&bytes.length<=2+2*cueLimit(kind)*cueRate){
    cueChoices.set(kind,{samples:new Int16Array(bytes.slice(2).buffer)});
   }
  }catch{} // A faulty clip must never block a profile or audio call.
 }));
}
function encodeCue(choice){
 if(!choice.samples)return choice.style?Uint8Array.of(choice.style):null;
 const bytes=new Uint8Array(choice.samples.byteLength+2);
 bytes.set([3,1]);bytes.set(new Uint8Array(choice.samples.buffer),2);return bytes;
}
// Original short UI effects. Give each event an independent contour, a
// filtered transient and a decaying resonant body, without media or a mic.
function cueBuffer(ctx,kind,loop,choice=cueChoices.get(kind)){
 const hz=ctx.sampleRate;
 if(choice?.samples){
  const x=choice.samples,tail=loop?cueRate*.55:0;
  const b=ctx.createBuffer(1,x.length+tail,cueRate),y=b.getChannelData(0);
  for(let i=0;i<x.length;i++)y[i]=x[i]/32768;
  return b;
 }
 const shapes={
  incoming:[[0,.36,542,660,.32],[.21,.42,812,876,.27]],
  outgoing:[[0,.47,440,453,.32],[.012,.44,456,469,.13]],
  direct:[[0,.22,605,854,.33],[.065,.155,940,1050,.16]],
  message:[[0,.081,595,738,.21]],
  mention:[[0,.22,760,1115,.32],[.09,.2,990,1260,.27]],
  join:[[0,.16,419,830,.38]],leave:[[0,.18,735,348,.35]]
 };
 const pulses=shapes[kind],last=pulses.at(-1),mode=choice?.style||0;
 const seconds=loop?(kind==='incoming'?2.65:3.18):kind==='message'?.082:last[0]+last[1]+.01;
 const buffer=ctx.createBuffer(1,Math.ceil(seconds*hz),hz),samples=buffer.getChannelData(0);
 let seed=91,noise=0;
 for(const [offset,length,from,to,amp] of pulses){
  const start=Math.round(offset*hz),count=Math.floor(length*hz);
  let phase=0;
  for(let i=0;i<count&&start+i<samples.length-1;i++){
   const t=i/hz,u=i/count,ratio=[1,1.21,.82][mode],a=mode===2?1-Math.exp(-7*u):u;
   phase+=2*Math.PI*ratio*(from+(to-from)*a)/hz;
   seed=(Math.imul(seed,1664525)+1013904223)>>>0;
   noise+=.24*(seed/2147483648-1-noise);
   const transit=mode===1?.22:mode===2?.11:.08;
   const envelope=Math.min(1,t/(kind==='message'?.003:.006))*(1-u)**(mode===1?1.5:2);
   const body=Math.sin(phase)+transit*Math.sin((mode===1?2.7:2.015)*phase)*Math.exp(-8*t)+
     .16*Math.sin(.5*phase)*Math.exp(-19*t)+.19*noise*Math.exp(-90*t);
   samples[start+i]+=amp*envelope*body;
  }
 }
 return buffer;
}
function cueWav(kind,choice){
 const array=cueBuffer(new OfflineAudioContext(1,1,cueRate),kind,false,choice).getChannelData(0);
 const bytes=new Uint8Array(44+array.length*2),d=new DataView(bytes.buffer);
 const tag=(at,text)=>{for(const ch of text)bytes[at++]=ch.charCodeAt(0);};
 tag(0,'RIFF');d.setUint32(4,bytes.length-8,true);tag(8,'WAVEfmt ');
 d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);
 d.setUint32(24,cueRate,true);d.setUint32(28,2*cueRate,true);
 d.setUint16(32,2,true);d.setUint16(34,16,true);tag(36,'data');d.setUint32(40,bytes.length-44,true);
 for(let i=0;i<array.length;i++)d.setInt16(44+i*2,Math.round(array[i]*32767),true);
 return new Blob([bytes],{type:'audio/wav'});
}
function clipCue(track,start,end){
 const hz=track.sampleRate,a=Math.round(start*hz),b=Math.min(track.length,Math.round(end*hz));
 const mono=new Float32Array(b-a),n=track.numberOfChannels;
 for(let c=0;c<n;c++){
  const src=track.getChannelData(c);
  for(let i=0;i<mono.length;i++)mono[i]+=src[a+i]/n;
 }
 const pcm=new Int16Array(mono.length);
 const ramp=Math.min(Math.floor(pcm.length/4),Math.round(hz*.012));
 let peak=0;
 for(let i=0;i<mono.length;i++){
  mono[i]*=Math.min(1,i/ramp,(mono.length-i-1)/ramp);
  peak=Math.max(peak,Math.abs(mono[i]));
 }
 const scale=32767*Math.min(1.6,.7/(peak||1));
 for(let i=0;i<mono.length;i++)pcm[i]=Math.round(mono[i]*scale);
 return {samples:pcm};
}

// V11. The compact and detailed editors use the same local PCM format.
// The full source stays in memory only while this panel is mounted.
const cueEvents30={
 incoming:'Входящий вызов',outgoing:'Исходящий вызов',direct:'Личное сообщение',
 message:'Канал',mention:'Упоминание',join:'Вход участника',leave:'Выход участника'
};
function cuePanel30(){
 const edge=(name,label)=>'<label>'+label+'<div class="row"><input type="range" data-id="V11.'+name+'" step="0.01" min="0" max="0" aria-label="'+label+', сек."><output>0</output> с</div></label>';
 return '<hr><label>Событие<select data-id="V11.event">'+Object.entries(cueEvents30).map(([k,title])=>'<option value="'+k+'">'+title+'</option>').join('')+'</select></label>'+
  '<button type="button" class="toggle" role="switch" aria-checked="false" data-id="V11.mute"><span class="row"><span class="grow">Без звука для этого события</span><span class="switch"></span></span></button>'+
  '<label>Сигнал<select data-id="V11.sound"><option value="0">Стандартный</option><option value="2">Капля</option><option value="1">Стекло</option><option value="custom">Свой файл</option></select></label>'+
  '<div class="stack" id="signalTrack30" hidden><label>До 32 МБ и 10 минут'+
  '<button class="secondary" type="button" data-id="V11.file"><span class="grow cut">Выбрать аудиофайл</span>'+frIcon('fold',16)+'</button></label>'+
  '<input type="file" id="signalInput30" accept="audio/*" hidden>'+
  '<div class="stack" id="signalRange30" hidden><span class="wave" aria-hidden="true"></span>'+edge('from','Начало')+edge('to','Конец')+'</div></div>'+
  '<div class="wrap"><button class="secondary" type="button" data-id="V11.play">'+frIcon('play')+'<span>Прослушать</span></button>'+
  '<button class="primary" type="button" data-id="V11.save"><span>Сохранить</span></button></div>'+
  '<small id="signalStatus30" role="status" hidden></small>';
}
function bindCuePanel30(buttons){
 const control=k=>$('[data-id="V11.'+k+'"]',dialog);
 const event=control('event'),mute=control('mute'),sound=control('sound'),file=control('file');
 const from=control('from'),to=control('to'),play=control('play'),save=control('save');
 const picker=$('#signalInput30',dialog),custom=$('#signalTrack30',dialog),range=$('#signalRange30',dialog);
 const status=$('#signalStatus30',dialog),wave=$('.wave',range),drafts=new Map();
 let kind=event.value,draft,open=true,busy=false,playing=false,raw=null;
 const active=()=>open&&!signal.aborted&&S.dialog==='uiSounds'&&event.isConnected;
 const say=text=>{status.hidden=!text;status.textContent=text||'';};
 const setPlaying=on=>{
  playing=on;
  if(active())play.innerHTML=frIcon(on?'pause':'play')+'<span>'+(on?'Остановить':'Прослушать')+'</span>';
 };
 const stop=()=>{buttons.stop();setPlaying(false);};
 const enabled=()=>{
  if(!active())return;
  for(const el of [event,mute,sound,file,from,to,save])el.disabled=busy;
  for(const el of $$('[data-do=uiSoundEdit],[data-do=uiSoundToggle]',dialog))el.disabled=busy;
  play.disabled=busy||!buttons.allowed(kind);
  const note='Включите сигналы и поднимите громкость в дополнительных настройках.';
  if(!busy&&!buttons.allowed(kind))say(note);else if(status.textContent===note)say('');
 };
 const total=t=>Math.floor(t.duration*100+.00001)/100;
 function draw(track){
  const count=44,levels=new Float32Array(count);
  for(let channel=0;channel<track.numberOfChannels;channel++){
   const samples=track.getChannelData(channel);
   for(let i=0;i<samples.length;i++){
    const j=Math.floor(i*count/samples.length);
    levels[j]=Math.max(levels[j],Math.abs(samples[i]));
   }
  }
  const top=Math.max(.01,...levels);
  wave.replaceChildren();
  for(const level of levels){
   const bar=document.createElement('i');
   bar.style.height=(6+Math.round(level/top*24))+'px';wave.append(bar);
  }
 }
 function seconds(){
  for(const el of [from,to]){
   el.nextElementSibling.textContent=Number(el.value).toLocaleString('ru-RU',{maximumFractionDigits:2});
   el.style.setProperty('--track',100*Number(el.value)/Number(el.max)+'%');
  }
 }
 function showTrack(){
  custom.hidden=sound.value!=='custom';range.hidden=!raw;
  if(!raw){$('span',file).textContent='Выбрать аудиофайл';return;}
  $('span',file).textContent=(draft.name||'Сохранённый фрагмент')+' · '+cueSeconds(total(raw));
  from.max=to.max=String(total(raw));from.value=String(draft.from);to.value=String(draft.to);
  seconds();draw(raw);
 }
 function setMute(off){
  draft.off=off;mute.setAttribute('aria-checked',String(off));$('.switch',mute).classList.toggle('on',off);
 }
 function selectEvent(){
  kind=event.value;
  const saved=cueChoices.get(kind),current=saved?.samples?'custom':String(saved?.style||0);
  draft=drafts.get(kind)||{off:buttons.muted(kind),style:current,clip:saved?.samples?saved:null};
  drafts.set(kind,draft);sound.value=draft.style;setMute(draft.off);
  raw=null;
  if(draft.file){
   showTrack();read(draft.file,true);return;
  }
  if(draft.clip){
   const pcm=draft.clip.samples;
   raw=new AudioBuffer({length:pcm.length,sampleRate:cueRate,numberOfChannels:1});
   const channel=raw.getChannelData(0);
   for(let i=0;i<pcm.length;i++)channel[i]=pcm[i]/32768;
   draft.from??=0;draft.to??=total(raw);
  }
  showTrack();enabled();
 }
 function invalid(){
  if(!raw)return 'Выберите аудиофайл до 32 МБ и 10 минут.';
  const ticks=Math.round((draft.to-draft.from)*100);
  if(ticks<=0)return 'Укажите конец позже начала.';
  if(ticks<10)return 'Выберите фрагмент не короче 0,1 с.';
  if(ticks>cueLimit(kind)*100)return 'Для этого события выберите фрагмент до '+cueLimit(kind)+' с.';
  return '';
 }
 function selected(){
  if(sound.value!=='custom')return {style:+sound.value};
  const error=invalid();if(error){say(error);return null;}
  if(draft.clip&&draft.from===0&&draft.to===total(raw))return draft.clip;
  return clipCue(raw,draft.from,draft.to);
 }
 event.onchange=()=>{
  if(busy)return;
  stop();say('');
  // Keep each selection and its file handle until the panel closes. Only
  // decode one track at once, including when switching back to a draft.
  selectEvent();
 };
 mute.onclick=()=>{stop();say('');setMute(!draft.off);};
 sound.onchange=()=>{stop();say('');draft.style=sound.value;showTrack();};
 file.onclick=()=>{if(!busy){stop();picker.click();}};
 picker.onchange=()=>{
  const audio=picker.files?.[0];picker.value='';
  read(audio);
 };
 async function read(audio,restoring=false){
  if(busy||!audio||!active())return;
  stop();busy=true;enabled();say('Читаем дорожку…');
  raw=null;draft.file=draft.clip=null;draft.name='';showTrack();
  try{
   const loaded=await readCue(audio,active);
   if(!loaded||!active())return;
   raw=loaded;draft.name=audio.name;draft.file=audio;
   if(!restoring){draft.from=0;draft.to=Math.min(cueLimit(kind),total(raw));}
   showTrack();say(invalid()||(total(raw)>cueLimit(kind)?'Выбран фрагмент до '+cueLimit(kind)+' с. В профиле сохранится только выделенная часть.':''));
  }catch(e){if(active())say(e.message||'Не удалось прочитать файл.');}
  finally{busy=false;enabled();}
 }
 from.oninput=to.oninput=()=>{stop();draft.from=+from.value;draft.to=+to.value;seconds();say(invalid());};
 play.onclick=()=>{
  if(busy||playing){stop();return;}
  const choice=selected();if(!choice)return;
  say('');setPlaying(true);buttons.play(kind,choice,()=>setPlaying(false));
 };
 save.onclick=async()=>{
  if(busy||!active())return;
  stop();const choice=selected();if(!choice)return;
  busy=true;enabled();say('Сохраняем…');
  try{
   await buttons.commit(kind,choice,draft.off);
   if(active())say('Сигнал сохранён · '+cueEvents30[kind]);
  }catch{if(active())say('Не удалось сохранить сигнал. Проверьте свободное место.');}
  finally{busy=false;enabled();}
 };
 selectEvent();
 return {enabled,
  synced:(key,off)=>{if(drafts.has(key))drafts.get(key).off=off;if(kind===key)setMute(off);},
  close:()=>{open=false;raw=null;drafts.clear();picker.onchange=null;buttons.stop();}
 };
}
async function readCue(file,active){
 if(!file.size||file.size>32*1024*1024)throw Error('Выберите аудиофайл до 32 МБ.');
 // Read metadata before decoding the whole track. Only local blob URLs.
 const audio=document.createElement('audio'),url=URL.createObjectURL(file);
 try{
  const d=await new Promise((ok,no)=>{
   const timer=setTimeout(no,12000);
   audio.onloadedmetadata=()=>{clearTimeout(timer);ok(audio.duration);};
   audio.onerror=()=>{clearTimeout(timer);no();};
   audio.preload='metadata';audio.src=url;
  }).catch(()=>0);
  if(!active())return;
  if(!d||!Number.isFinite(d))throw Error('Не удалось прочитать файл. Попробуйте MP3 или WAV.');
  if(d>600)throw Error('Выберите дорожку длиной до 10 минут.');
  if(d<.1)throw Error('Звук должен длиться не меньше 0,1 с.');
 }finally{audio.removeAttribute('src');audio.load();URL.revokeObjectURL(url);}
 const data=await file.arrayBuffer();
 if(!active())return;
 const raw=await new OfflineAudioContext(1,1,cueRate).decodeAudioData(data).catch(()=>null);
 if(!active())return;
 if(!raw||raw.sampleRate!==cueRate||raw.numberOfChannels>2||raw.duration<.1||raw.duration>600.1)
  throw Error('Нужен моно- или стереофайл до 10 минут. Попробуйте MP3 или WAV.');
 return raw;
}
// A complete track overview and a close view with independently draggable
// in/out points. Times use centiseconds so a round trip never crosses limits.
function cueTimeline(track,kind,changed){
 const cvs=$('#cueWave'),range=$('#cueOffset'),from=$('#cueFrom'),to=$('#cueTo'),length=$('#cueLength');
 const max=Math.floor(track.duration*100),limit=cueLimit(kind)*100;
 let a=0,b=Math.min(limit,max),lo=0,hi=max,drag=null;
 const cap=(v,x,y)=>Math.max(x,Math.min(v,y));
 const asTime=v=>Math.floor(v/6000)+':'+String(Math.floor(v/100)%60).padStart(2,'0')+'.'+String(v%100).padStart(2,'0');
 const views=Array.from({length:track.numberOfChannels},(_,c)=>track.getChannelData(c));
 const peakCount=4096,peaks=new Float32Array(peakCount);
 for(const s of views)for(let i=0;i<s.length;i++){
  const col=Math.floor(i*peakCount/s.length);
  peaks[col]=Math.max(Math.abs(s[i]),peaks[col]);
 }
 const top=Math.max(.1,...peaks);
 function draw(){
  const g=cvs.getContext('2d'),w=cvs.width,h=cvs.height;
  const x=t=>Math.round(w*(t-lo)/(hi-lo));
  const left=x(a),right=x(b);
  const style=getComputedStyle(dialog),accent=style.getPropertyValue('--accent').trim();
  g.clearRect(0,0,w,h);
  g.fillStyle=accent;g.globalAlpha=.14;g.fillRect(left,0,right-left,h);g.globalAlpha=1;
  for(let i=0;i<w;i+=6){
   const j=Math.floor((lo+(hi-lo)*i/w)/max*peakCount),k=Math.ceil((lo+(hi-lo)*(i+6)/w)/max*peakCount);
   let peak=0;
   for(let c=j;c<k&&c<peakCount;c++)peak=Math.max(peak,peaks[c]);
   const bar=Math.max(4,peak/top*(h-28));
   g.fillStyle=i>=left&&i<=right?accent:style.getPropertyValue('--muted').trim();
   g.globalAlpha=i>=left&&i<=right?1:.55;g.fillRect(i,(h-bar)/2,3.7,bar);
  }
  g.globalAlpha=1;
  for(const edge of [left,right]){
   const at=cap(edge,10,w-10);
   g.fillStyle=accent;g.fillRect(at-2.5,0,5,h);
   g.beginPath();g.roundRect(at-10,h/2-24,20,48,9);g.fill();
   g.fillStyle=style.getPropertyValue('--ink').trim();g.fillRect(at-1.5,h/2-11,3,22);
  }
  $('#cueLeft').textContent=asTime(lo);$('#cueRight').textContent=asTime(hi);
  $('#cueCursor').style.left=(100*(a-lo)/(hi-lo))+'%';
  $('#cueCursor').style.setProperty('--cue-end',100*(b-lo)/(hi-lo)+'%');
 }
 function sync(center=true){
  changed();
  if(center){
   const span=Math.min(max,Math.max(limit*2,700));
   lo=cap(Math.round((a+b-span)/2),0,max-span);hi=lo+span;
  }
  from.value=(a/100).toFixed(2);to.value=(b/100).toFixed(2);
  from.max=((max-10)/100).toFixed(2);to.max=(max/100).toFixed(2);
  length.textContent=cueSeconds((b-a)/100)+' из '+cueSeconds(limit/100);
  range.max=max-(b-a);range.value=a;
  range.style.setProperty('--offset',100*a/Math.max(1,+range.max)+'%');
  range.style.setProperty('--track',100*a/Math.max(1,+range.max)+'%');
  range.disabled=max===b-a;
  draw();
 }
 function shift(start){
  const len=b-a;a=cap(start,0,max-len);b=a+len;
 }
 range.oninput=()=>{shift(+range.value);sync();};
 from.onchange=()=>{
  const next=cap(Math.round(from.valueAsNumber*100),0,max-10);
  if(Number.isFinite(next)){
   if(next>b-10||next<b-limit)b=Math.min(max,next+(b-a));
   a=next;
  }
  sync();
 };
 to.onchange=()=>{
  const end=cap(Math.round(to.valueAsNumber*100),10,max);
  if(Number.isFinite(end)){
   if(end<a+10||end>a+limit)a=Math.max(0,end-(b-a));
   b=end;
  }
  sync();
 };
 const position=e=>{
  const r=cvs.getBoundingClientRect();
  return Math.round(lo+cap((e.clientX-r.left)/r.width,0,1)*(hi-lo));
 };
 cvs.onpointerdown=e=>{
  if(drag||e.button)return;
  const t=position(e),near=Math.min((b-a)/2,(hi-lo)*18/cvs.clientWidth);
  const mode=Math.abs(t-a)<=near?'in':Math.abs(t-b)<=near?'out':'move';
  if(mode==='move'&&(t<a||t>b)){shift(t-Math.round((b-a)/2));sync();}
  drag={id:e.pointerId,mode,dx:position(e)-a};
  cvs.setPointerCapture(e.pointerId);
 };
 cvs.onpointermove=e=>{
  if(drag?.id!==e.pointerId)return;
  const t=position(e);
  if(drag.mode==='in')a=cap(t,Math.max(0,b-limit),b-10);
  else if(drag.mode==='out')b=cap(t,a+10,Math.min(max,a+limit));
  else shift(t-drag.dx);
  sync(false);
 };
 cvs.onlostpointercapture=cvs.onpointerup=cvs.onpointercancel=e=>{
  if(drag?.id===e.pointerId){drag=null;sync();}
 };
 $('#cueStart').textContent='0:00';$('#cueEnd').textContent=asTime(max);
 sync();
 return ()=>clipCue(track,a/100,b/100);
}
function cueEditorBody(kind,label){
 const system={incoming:'calls',direct:'messages',message:'channels'}[kind];
 return '<div class="cue-edit"><div class="cue-title">'+icon('Music',19)+'<b>'+esc(label)+'</b></div>'+
  '<div class="cue-picks">'+cueNames.map((name,n)=>'<button '+act('cueStyle',n)+'>'+name+'</button>').join('')+'</div>'+
  '<button class="cue-file" '+act('cueFile')+'>'+icon('FolderOpen',20)+'<span><b>Выбрать свой звук</b><small>MP3, WAV и другие · до 32 МБ и 10 мин</small></span></button>'+
  '<input type="file" id="cueInput" accept="audio/*" hidden>'+
  '<div id="cueTrim" hidden><div class="cue-readout"><b>Фрагмент</b><output id="cueLength"></output></div>'+
  '<div class="cue-graph"><canvas id="cueWave" width="864" height="184" aria-label="Двигайте фрагмент или его границы по волне"></canvas><i id="cueCursor" hidden></i></div>'+
  '<div class="cue-scale"><span id="cueLeft"></span><span id="cueRight"></span></div>'+
  '<div class="cue-fields"><label>Начало, с<input type="number" id="cueFrom" min="0" step="0.01" inputmode="decimal"></label>'+
  '<label>Конец, с<input type="number" id="cueTo" min="0.10" step="0.01" inputmode="decimal"></label></div>'+
  '<label class="cue-full" for="cueOffset">Положение на всей дорожке</label>'+
  '<input type="range" id="cueOffset" min="0" step="1" aria-label="Сдвинуть фрагмент по дорожке">'+
  '<div class="cue-scale"><span id="cueStart"></span><span id="cueEnd"></span></div></div>'+
  '<div class="cue-audition"><button class="btn quiet" '+act('cuePlay')+'>'+icon('Play',17)+'Слушать</button>'+
  '<span id="cueInfo"></span></div><p id="cueFeedback" role="status"></p>'+
  '<p class="cue-note">До '+cueLimit(kind)+' с. '+(cueLimit(kind)===20?'Во время вызова звук повторяется. ':'')+
  'В профиле сохраняется только выбранный отрезок.</p>'+
  (system&&window.frameRoomAndroid?'<details class="cue-system"><summary>Звук в фоне Android</summary>'+
   '<p>Сохраните звук в папку Notifications. Затем откройте настройки и выберите этот файл в пункте «Звук». Он будет доступен вне FrameRoom.</p>'+
   '<div><button class="btn quiet" '+act('cueExport')+'>Сохранить WAV</button>'+
   '<button class="btn quiet" '+act('callSettings',system)+'>В Android</button></div></details>':'')+'</div>';
}
// Preview and edits are transient. Changing a dialog releases any decoded track.
let soundEditorExit=null;
function clearSoundEdit(){
 const close=soundEditorExit;soundEditorExit=null;close?.();
}
function openCueEditor(kind,label,buttons){
 const saved=cueChoices.get(kind)||{style:0};
 present('cueEditor','Звук уведомления',cueEditorBody(kind,label),
  '<button class="btn cancelbtn" '+act('uiSounds')+'>Отмена</button><button class="btn primary" '+act('cueSave')+'>Сохранить</button>',
  'cue-editor','uiSounds');
 const picker=$('#cueInput'),play=$('[data-do=cuePlay]',dialog),ok=$('[data-do=cueSave]',dialog),
  hint=$('#cueFeedback'),trim=$('#cueTrim'),exportBtn=$('[data-do=cueExport]',dialog);
 let draft=saved,cut=null,open=true,busy=false,playing=false;
 const active=()=>open&&!signal.aborted&&S.dialog==='cueEditor'&&picker.isConnected;
 const selected=()=>cut?cut():draft;
 const setPlaying=on=>{
  if(!active())return;
  playing=on;
  const cursor=$('#cueCursor');
  cursor.hidden=!(on&&cut);
  for(const animation of cursor.getAnimations())animation.cancel();
  if(!cursor.hidden){
   const seconds=Number($('#cueTo').value)-Number($('#cueFrom').value);
   cursor.animate([{left:cursor.style.left},{left:cursor.style.getPropertyValue('--cue-end')}],
    {duration:Math.max(100,Math.round(1000*seconds)),easing:'linear',fill:'forwards'});
  }
  play.innerHTML=icon(on?'Pause':'Play',17)+(on?'Стоп':'Слушать');
 };
 const stop=()=>{buttons.stop();setPlaying(false);};
 function update(){
  if(!active())return;
  $('#cueInfo').textContent=cut?'Выбранный отрезок':cueLabel(draft);
  for(const el of $$('[data-do=cueStyle]',dialog))el.setAttribute('aria-pressed',!cut&&!draft.samples&&Number(el.dataset.val)===draft.style);
  for(const el of $$('[data-do=cueStyle],[data-do=cueFile],#cueTrim input',dialog))el.disabled=busy||
   el.id==='cueOffset'&&Number(el.max)===0;
  trim.inert=busy;
  ok.disabled=busy;play.disabled=busy||!buttons.allowed();
  if(exportBtn)exportBtn.disabled=busy;
  trim.hidden=!cut;
 }
 function audition(){
  if(playing){stop();return;}
  if(busy||!buttons.allowed())return;
  setPlaying(true);buttons.play(selected(),()=>setPlaying(false));
 }
 function status(text=''){hint.textContent=text;hint.hidden=!text;}
 function clearTrack(){
  cut=null;
  if(!$('#cueWave'))return;
  const cvs=$('#cueWave');
  cvs.onpointermove=cvs.onpointerdown=cvs.onlostpointercapture=cvs.onpointerup=cvs.onpointercancel=null;
  $('#cueOffset').oninput=$('#cueFrom').onchange=$('#cueTo').onchange=null;
 }
 picker.onchange=async()=>{
  const file=picker.files?.[0];picker.value='';
  if(busy||!file||!active())return;
  stop();busy=true;update();status('Читаем дорожку…');
  try{
   const raw=await readCue(file,active);if(!raw||!active())return;
   clearTrack();cut=cueTimeline(raw,kind,stop);status();
  }catch(e){if(active())status(e.message||'Не удалось прочитать аудио.');}
  finally{busy=false;update();}
 };
 for(const el of $$('[data-do=cueStyle]',dialog))el.onclick=()=>{
  if(busy)return;
  stop();clearTrack();draft={style:+el.dataset.val};status();update();audition();
 };
 $('[data-do=cueFile]',dialog).onclick=()=>{if(!busy){stop();picker.click();}};
 play.onclick=audition;
 ok.onclick=async()=>{
  if(busy||!active())return;
  stop();busy=true;update();const choice=selected();
  try{
   await chatStore.localCue(kind,encodeCue(choice));
   if(signal.aborted)return;
   if(choice.samples||choice.style)cueChoices.set(kind,choice);else cueChoices.delete(kind);
   if(active())buttons.done();
  }catch{if(active())status('Не удалось сохранить звук. Проверьте свободное место.');}
  finally{busy=false;update();}
 };
 if(exportBtn)exportBtn.onclick=async()=>{
  if(busy||!active())return;
  stop();busy=true;update();
  try{
   await window.FrameAndroid.save(cueWav(kind,selected()),'FrameRoom-'+kind+'.wav');
   if(active())status('Файл сохранён. Нажмите «В Android» и выберите его в разделе «Звук».');
  }catch{if(active())status('Файл не сохранён.');}
  finally{busy=false;update();}
 };
 soundEditorExit=()=>{
  open=false;buttons.stop();picker.onchange=null;clearTrack();
 };
 status(buttons.allowed()?'':'Звуки выключены. Для предпрослушивания включите их в настройках.');
 update();
}
