// Local, per-call observations. A pulse is a hint from an already verified
// peer. It can neither admit a participant nor change a route or a key.
(()=>{
'use strict';
// A selected ICE pair counts both directions of this one connection. Never
// add RTP or SCTP counters on top or expose peer addresses in the UI.
const readings=new WeakMap();
function sample(pc,stats,at=performance.now()){
 let pair;
 const selected=new Set(),nominated=[];
 for(const r of stats.values()){
  if(r.type==='transport'&&r.selectedCandidatePairId)selected.add(r.selectedCandidatePairId);
  if(r.type==='candidate-pair'&&r.nominated&&r.state==='succeeded')nominated.push(r);
 }
 if(selected.size===1)pair=stats.get([...selected][0]);
 else if(!selected.size&&nominated.length===1)pair=nominated[0];
 if(!pair||pair.type!=='candidate-pair'||pair.state&&pair.state!=='succeeded'){
  readings.delete(pc);return null;
 }
 const types=[stats.get(pair.localCandidateId)?.candidateType,stats.get(pair.remoteCandidateId)?.candidateType];
 const route=types.includes('relay')?'TURN':types.every(t=>['host','srflx','prflx'].includes(t))?'P2P':null;
 const {bytesSent:tx,bytesReceived:rx}=pair,old=readings.get(pc);
 const bytes=[tx,rx].every(n=>Number.isSafeInteger(n)&&n>=0)?tx+rx:null;
 const stamp=Number.isFinite(pair.timestamp)?pair.timestamp:at;
 const elapsed=stamp-old?.stamp;
 const same=old&&old.id===(pair.id||[...selected][0])&&route===old.data.route&&old.data.bytes!==null&&
  bytes!==null&&tx>=old.tx&&rx>=old.rx;
 if(same&&elapsed>=0&&elapsed<250&&at-old.at<5000)return old.data;
 const rate=same&&elapsed>=250&&elapsed<=8000?Math.round((bytes-old.data.bytes)*1000/elapsed):null;
 const data=Object.freeze({route,bytes,rate,rtt:Number.isFinite(pair.currentRoundTripTime)?Math.round(pair.currentRoundTripTime*1000):null});
 readings.set(pc,{id:pair.id||[...selected][0],at,stamp,tx,rx,data});
 return data;
}
// The panel polls only while visible. A pass never starts a probe or a network request.
const polling=new WeakMap();
function read(pc){
 if(!pc?.getStats||pc.connectionState==='closed'||pc.connectionState==='failed')return null;
 const now=performance.now(),last=readings.get(pc);
 if(!polling.has(pc)&&(!last||now-last.at>=850)){
  const task=Promise.resolve().then(()=>pc.getStats()).then(stats=>sample(pc,stats))
   .catch(()=>readings.delete(pc)).finally(()=>polling.delete(pc));
  polling.set(pc,task);
 }
 return last&&now-last.at<5500?last.data:null;
}
function profile(link){
 if(!link?.pc||link.dc?.readyState!=='open')return null;
 const usage=read(link.pc);
 const route=usage?.route==='TURN'?'WebRTC · TURN':
  usage?.route==='P2P'?'WebRTC · напрямую':'WebRTC · маршрут уточняется';
 return {usage,route,rtt:usage?.rtt};
}
window.FrameTraffic=Object.freeze({read,sample,profile});
const beat=5000,sampleMs=2500,fresh=beat*2.5,historyMs=600000;
const finite=n=>Number.isFinite(n)&&n>=0;
const rounded=value=>finite(value)?Math.round(value):null;
const codes=['unknown','good','poor','recovering','lost'];
const worst=values=>['lost','recovering','poor','unknown','good'].find(k=>values.includes(k))||'unknown';
const flow=['unknown','ok','idle','lost'];
const elapsed=(now,t)=>Number.isFinite(t)?Math.max(0,now-t):Infinity;
const liveQuality=s=>s==='good'||s==='poor';
const flowText={ok:'идёт',idle:'пауза',lost:'нет пакетов',unknown:'нет данных'};
const syncText={ok:'подтверждён',checking:'сверяется',different:'есть расхождение',unknown:'нет подтверждения'};
const numeric=(n,unit)=>n===null?'—':n+unit;
const positionLabel=position=>position===0?'Вы':'Участник №'+position;

// Copy counters only. Native RTCStats objects may contain IPs, ports,
// certificate fingerprints and implementation-specific identifiers.
function counters(stats){
 let input,output,pair,feedback;
 for(const r of stats.values()){
  if(r.type==='transport'&&r.selectedCandidatePairId)pair=stats.get(r.selectedCandidatePairId)||pair;
  if(r.type==='candidate-pair'&&!pair&&r.nominated&&r.state==='succeeded')pair=r;
  if((r.kind||r.mediaType)!=='audio')continue;
  if(r.type==='inbound-rtp'&&!r.isRemote)input=r;
  if(r.type==='outbound-rtp'&&!r.isRemote)output=r;
  if(r.type==='remote-inbound-rtp')feedback=r;
 }
 const a=stats.get(pair?.localCandidateId)?.candidateType,b=stats.get(pair?.remoteCandidateId)?.candidateType;
 const route=a==='relay'||b==='relay'?'TURN':[a,b].every(x=>['host','srflx','prflx'].includes(x))?'P2P':null;
 const rtt=finite(feedback?.roundTripTime)?feedback.roundTripTime:pair?.currentRoundTripTime;
 return {rtt:rounded(rtt*1000),jitter:rounded(input?.jitter*1000),route,
  inId:input?.id,outId:output?.id,received:input?.packetsReceived,sent:output?.packetsSent,lost:input?.packetsLost};
}
function progress(previous,next,inbound){
 const id=inbound?'inId':'outId',k=inbound?'received':'sent';
 if(!previous||previous[id]!==next[id]||!finite(previous[k])||!finite(next[k])||next[k]<previous[k])return null;
 return next[k]-previous[k];
}
function measure(s,next,now,canReceive,canSend){
 const prev=elapsed(now,s.measured)<fresh?s.stats:null;
 const rx=progress(prev,next,true),tx=progress(prev,next,false);
 s.loss=null;
 if(rx!==null&&Number.isFinite(prev.lost)&&Number.isFinite(next.lost)){
  const missing=Math.max(0,next.lost-prev.lost);
  if(rx+missing>0)s.loss=Math.round(1000*missing/(rx+missing))/10;
 }
 s.stats=next;s.measured=now;
 // A pause, PTT, DTX, a reset or unavailable stats must not look like
 // one-way audio. Only corroborated delivery failures trigger a repair.
 s.rx=!canReceive?'idle':rx>0?'ok':'unknown';
 s.tx=!canSend?'idle':tx>0?'ok':'unknown';
 s.still=canReceive&&rx===0?(prev?s.still??now:now):null;
 if(s.still!==null&&elapsed(now,s.still)>=beat&&s.lastSend>=s.still&&elapsed(now,s.lastSend)<fresh)s.rx='lost';
}
window.createFrameVoiceHealth=function(options){
 const {self,clock,send,permitted,repair,canRepair,repeat,tryLink,mic,meshStats,resumeSender}=options;
 let session,timer,rows,events,labels,nextNumber,restored,began,manualAt,nextBeat,identity,stamp,sequence;
 const valid=()=>session&&!session.ringing;
 const mesh=()=>!!session?.peer;
 const peers=()=>mesh()?[session.peer]:Array.from(session.peers.values()).filter(p=>p.joined);
 const group=()=>!mesh()&&(session.channel||peers().length>1);
 const latest=(s,now)=>s.report&&elapsed(now,s.report.at)<fresh?s.report:null;
 function log(text){
  if(!valid())return;
  const at=clock();
  events.push({at,text});
  while(events.length>128||elapsed(at,events[0].at)>historyMs)events.shift();
 }
 function number(id){
  if(id===self)return 0;
  if(!labels.has(id)){
   if(labels.size>=64)labels.delete(labels.keys().next().value);
   labels.set(id,++nextNumber);
  }
  return labels.get(id);
 }
 function note(id,text){log(positionLabel(number(id))+' · '+text);}
 function stop(){
  clearTimeout(timer);timer=null;
  session=rows=events=labels=identity=stamp=null;
 }
 function start(c){
  stop();session=c;rows=new Map();labels=new Map();events=[];
  nextNumber=restored=sequence=0;manualAt=null;began=clock();nextBeat=began+beat;
  log('Начало сеанса');
  schedule(1000);
 }
 function schedule(ms){
  const c=session;
  const task=timer=setTimeout(()=>{
   if(!valid()||session!==c||timer!==task)return;
   tick();
   if(valid()&&session===c)schedule(sampleMs);
  },ms);
 }
 function row(p){
  let s=rows.get(p.id);
  if(!s){
   s={since:clock()};rows.set(p.id,s);
   note(p.id,'В канале');
  }
  if(s.peer!==p&&!mesh()){
   // RTC counters, replay windows and feedback belong to a single
   // generation. Cooldowns belong to the participant, across replacements.
   const previous=s;
   s={peer:p,since:previous.since,active:previous.active,down:previous.down,
    manual:previous.manual,auto:previous.auto,backoff:previous.backoff,tries:previous.tries,lastRoute:previous.lastRoute};
   rows.set(p.id,s);
  }
  return s;
 }
 function resetIdentity(){
  identity=null;stamp=null;
  if(rows)for(const s of rows.values()){
   s.report=null;s.lastSend=null;s.sendProof=0;s.still=null;
  }
 }
 function membership(){
  const c=session,ids=[self,...peers().map(p=>p.id)].sort();
  const edition=c.edition||'';
  const key=[c.host,edition,...ids].join('/');
  if(identity?.key===key)return;
  resetIdentity();
  const who=identity={key,ids};
  // Use an independent per-call comparison value, never the user-facing
  // verification string. No list of contacts or participants goes on wire.
  FrameCallSecurity.roster('health/'+c.sid+'/'+c.host+'/'+edition,ids).then(code=>{
   if(session===c&&identity===who)stamp=code.replaceAll(' ','').toLowerCase();
  }).catch(()=>{if(identity===who)identity=null;});
 }
 function update(p,s,now){
  const live=mesh()?session.secure&&session.phase==='active':p.secure&&p.phase==='active'&&p.pc?.connectionState==='connected';
  if(live){
   if(!s.active){s.active=true;note(p.id,'Защищённая связь установлена');}
   else if(s.down!=null){restored++;note(p.id,'Связь восстановлена');}
   s.since=now;s.down=null;s.linkDelay=0;
   if(s.auto!=null&&elapsed(now,s.auto)>60000)s.tries=0;
  }else if(s.down==null){
   s.down=now;
   if(s.active)note(p.id,'Восстанавливаем связь');
  }
  return live;
 }
 function changed(p,reason){
  if(!valid()||!p.joined)return;
  const s=row(p);
  if(reason==='leave'){
   rows.delete(p.id);note(p.id,'Вышел из разговора');resetIdentity();return;
  }
  if(reason==='lost'){
   if(s.down==null&&s.active)note(p.id,'Восстанавливаем связь');
   s.down??=clock();s.report=null;s.still=null;s.lastSend=null;s.sendProof=0;s.stats=null;
  }else update(p,s,clock());
 }
 function observe(p,s,now){
  if(elapsed(now,s.measured)<800)return;
  if(mesh()){
   const stat=meshStats(session.sid);
   s.usage=stat?.usage||null;
   if(stat)measure(s,{rtt:rounded(stat.rttMs),route:'Mesh',jitter:null,sent:stat.sent,received:stat.received},now,
    !p.muted&&!session.deaf,!session.muted&&!session.deaf);
   return;
  }
  const c=session,pc=p.pc;
  if(!pc?.getStats||s.observing||!permitted(p))return;
  const pending=s.observing={};
  Promise.resolve().then(()=>pc.getStats()).then(stats=>{
   if(session!==c||rows.get(p.id)!==s||s.observing!==pending||p.pc!==pc||!permitted(p))return;
   const at=clock(),next=counters(stats);
   s.usage=sample(pc,stats,at);
   // Multiple nominated pairs without a selected transport are ambiguous.
   next.route=s.usage?.route||null;
   if(next.route&&next.route!==s.lastRoute){
    note(p.id,s.lastRoute?'Маршрут звука изменился · '+s.lastRoute+' → '+next.route:'Маршрут звука · '+next.route);
    s.lastRoute=next.route;
   }
   const open=mic(p);
   measure(s,next,at,!p.muted&&!p.deaf&&p.track?.readyState==='live',open);
   if(open&&p.sender&&!p.sender.track){
    s.detached??=at;
    if(elapsed(at,s.detached)>=sampleMs-100&&elapsed(at,s.rebound)>15000&&resumeSender(p)){
     s.rebound=at;note(p.id,'Повторное подключение текущего микрофона');
    }
   }else s.detached=null;
   if(s.rx==='lost'&&elapsed(at,s.still)>=10000&&s.lastSend>=s.still+beat&&
      s.sendProof>=2&&elapsed(at,s.auto)>=(s.backoff||0)&&canRepair(p)){
    s.auto=at;s.tries=(s.tries||0)+1;s.backoff=Math.min(120000,15000*2**Math.min(s.tries-1,3));
    note(p.id,'Нет поступления пакетов при подтверждённой передаче');
    repair(p,false);
   }
   if(s.still===null)s.sendProof=0;
  }).catch(()=>{}).finally(()=>{if(s.observing===pending)s.observing=null;});
 }
 function detail(p,now){
  const s=row(p),live=update(p,s,now),report=latest(s,now);
  const measured=elapsed(now,s.measured)<fresh&&live&&s.stats;
  const tx=!measured?'unknown':s.tx==='ok'&&report?.rx==='lost'?'lost':s.tx;
  const rx=measured?s.rx:'unknown',loss=measured?s.loss:null;
  const rtt=measured?measured.rtt:null,jitter=measured?measured.jitter:null;
  const route=mesh()?'Mesh':measured?measured.route:null;
  const waiting=elapsed(now,s.down);
  let quality,stage;
  if(!live){
   quality=waiting>=20000?'lost':'recovering';
   stage=waiting>=20000?'Нет связи · повторяем':
    p.recovering||p.repairing||p.relinking||s.active?'Восстанавливаем связь':
    p.pc?.connectionState==='connected'?'Проверяем защиту':'Подключаемся к участнику';
  }else if(rx==='lost'||tx==='lost'){
   quality='lost';stage=rx==='lost'?'Не поступает звук':'Нет подтверждения приёма';
  }else{
   quality=rtt>=180||loss>=3||jitter>=40?'poor':
    measured&&rx!=='unknown'&&(mesh()||tx!=='unknown')&&(rx==='ok'||!mesh()&&tx==='ok'||rtt!==null)?'good':'unknown';
   stage=quality==='poor'?'Нестабильная связь':
    rx==='unknown'&&!p.muted?'Ожидаем аудиопоток':'Соединение установлено';
  }
  if(s.previous!==quality){
   if(quality==='poor')note(p.id,'Снизилось качество связи');
   if(quality==='lost')note(p.id,'Нет связи');
   if(liveQuality(quality)&&s.previous==='lost')note(p.id,'Пакеты снова поступают');
   s.previous=quality;
  }
  return {id:p.id,quality,stage,rtt,loss,jitter,route,rx,tx,usage:measured?s.usage:null,
   canRepair:!mesh()&&elapsed(now,s.manual)>=12000&&canRepair(p)};
 }
 function publish(list,now,ask=false,only=null){
  if(mesh()||!stamp||!identity)return;
  const state=new Map(list.map(p=>[p.id,detail(p,now)]));
  const bits=identity.ids.map(id=>codes.indexOf(state.get(id)?.quality||'unknown')).join('');
  const seq=++sequence;
  for(const p of list){
   if(only&&p!==only||!p.diagnostics||!permitted(p))continue;
   const s=row(p);
   if(elapsed(now,s.emitted)<900)continue;
   const v=state.get(p.id);
   const seen=session.channel&&p.id===session.host?p.rosterSeen||0:undefined;
   if(send(p.id,'pulse',{seq,stamp,bits,seen,rx:flow.indexOf(v.rx),tx:flow.indexOf(v.tx),ask:ask||undefined}))s.emitted=now;
  }
 }
 function tick(force=false){
  if(!valid())return;
  const now=clock(),list=peers(),due=now>=nextBeat;
  if(!mesh())membership();
  for(const p of list){
   const s=row(p);
   if(update(p,s,now))observe(p,s,now);
   else if(!mesh()&&group()&&elapsed(now,s.down)>=20000&&elapsed(now,s.link)>=(s.linkDelay||0)){
    s.link=now;s.linkDelay=Math.min(40000,(s.linkDelay||10000)*2);
    if(tryLink(p))note(p.id,'Повторная проверка маршрута');
   }
   if(!mesh()&&session.channel&&session.host===self&&due&&
      !p.established&&!p.ready&&!p.secure&&elapsed(now,s.since)>=beat&&elapsed(now,s.resend)>=beat){
    // The first admission may have been lost before a pulse was possible.
    s.resend=now;repeat(p);
   }
  }
  if(due||force){
   if(due)nextBeat=now+beat;
   publish(list,now,force);
  }
 }
 function receive(p,m){
  if(!valid()||mesh()||!p.diagnostics||!permitted(p)||!Number.isSafeInteger(m.seq)||m.seq<1||
     typeof m.stamp!=='string'||!/^[a-f0-9]{32}$/.test(m.stamp)||
     typeof m.bits!=='string'||!/^[0-4]{2,6}$/.test(m.bits)||
     !Number.isInteger(m.rx)||!flow[m.rx]||!Number.isInteger(m.tx)||!flow[m.tx])return;
  const now=clock(),s=row(p);
  if(m.seq<=(s.seq||0)||elapsed(now,s.accepted)<800)return;
  s.seq=m.seq;s.accepted=now;membership();
  if(!stamp)return;
  const match=m.stamp===stamp&&m.bits.length===identity.ids.length;
  // A pair grant can change while the member IDs stay identical. A stale
  // receipt may request a replay, never install or acknowledge a grant.
  const missed=session.channel&&session.host===self&&Number.isSafeInteger(m.seen)&&m.seen>=0&&
    m.seen<p.rosterOrder&&p.ackOrder!==p.rosterOrder;
  if(!match){
   if(!s.report||s.report.match)note(p.id,'Состав отличается');
  }else if(s.report&&!s.report.match)note(p.id,'Состав совпадает');
  if((!match||missed)&&session.host===self&&elapsed(now,s.resend)>=beat){
   s.resend=now;repeat(p);
  }
  s.report={at:now,match,bits:match?m.bits:'',rx:match?flow[m.rx]:'unknown'};
  if(match&&flow[m.tx]==='ok'&&s.still!=null){
   if(elapsed(now,s.lastSend)>=fresh)s.sendProof=0;
   s.lastSend=now;s.sendProof=(s.sendProof||0)+1;
  }else if(flow[m.tx]!=='ok'||!match){s.sendProof=0;s.lastSend=null;}
  if(m.ask===true&&elapsed(now,s.reply)>=beat){
   s.reply=now;publish(peers(),now,false,p);
  }
 }
 function snapshot(sid){
  if(!valid()||session.sid!==sid)return null;
  const now=clock(),list=peers(),isMesh=mesh();
  if(!isMesh)membership();
  const details=list.map(p=>detail(p,now));
  const links=details.map(p=>({a:self,b:p.id,quality:p.quality}));
  const reports=list.map(p=>latest(row(p),now));
  for(let i=0;i<list.length;i++)for(let j=0;j<i;j++){
   const a=list[i].id,b=list[j].id;
   const x=codes[reports[i]?.bits[identity.ids.indexOf(b)]],y=codes[reports[j]?.bits[identity.ids.indexOf(a)]];
   // Endpoints must independently agree before another pair appears healthy.
   links.push({a,b,quality:x&&y?worst([x,y]):'unknown'});
  }
  const age=list.length&&list.every(p=>Number.isFinite(row(p).report?.at))?
   Math.floor(Math.max(...list.map(p=>elapsed(now,row(p).report.at)))/1000):null;
  const sync=isMesh||!list.length?'unknown':reports.some(r=>r&&!r.match)?'different':
   reports.every(r=>r?.match)?'ok':list.some(p=>p.ready&&!p.diagnostics)||elapsed(now,began)>fresh?'unknown':'checking';
  const quality=worst([...links.map(l=>l.quality),...(sync==='different'?['recovering']:group()&&sync!=='ok'?['unknown']:[])]);
  return {sid,mesh:isMesh,channel:!!session.channel,group:group(),members:1+list.length,
   peers:details,pairs:links.length,connected:links.filter(l=>liveQuality(l.quality)).length,
   unknown:links.filter(l=>l.quality==='unknown').length,quality,links,age,sync,restored,
   canCheck:list.length>0&&elapsed(now,manualAt)>=beat,
   events:events.filter(e=>elapsed(now,e.at)<=historyMs).map(e=>{
    const t=Math.floor(elapsed(e.at,began)/1000);
    return '+'+Math.floor(t/60)+':'+String(t%60).padStart(2,'0')+'  '+e.text;
   })};
 }
 function check(sid){
  if(!snapshot(sid)?.canCheck)return false;
  manualAt=clock();log('Проверка связи');tick(true);return true;
 }
 function manual(sid,id){
  const peer=snapshot(sid)?.peers.find(p=>p.id===id);
  if(!peer?.canRepair)return false;
  const p=session.peers.get(id),s=row(p);
  if(!repair(p,true))return false;
  s.manual=clock();const next=rows.get(id);if(next)next.manual=s.manual;
  note(id,'Восстановление по запросу');return true;
 }
 function text(sid){
  const v=snapshot(sid);
  if(!v)return '';
  const lines=['FrameRoom · '+(v.mesh?'Mesh':v.group?'Группа':'Звонок'),
   'Участников '+v.members+' · соединений '+v.connected+'/'+v.pairs+' · без данных '+v.unknown,
   'Состав · '+syncText[v.sync]+' · сверка '+numeric(v.age,' с назад')+' · восстановлено '+v.restored];
  for(const p of v.peers)lines.push(positionLabel(number(p.id))+' · '+p.stage+' · '+(p.route||'маршрут неизвестен')+
   (v.mesh?' · задержка управления '+numeric(p.rtt,' мс'):
    ' · RTT '+numeric(p.rtt,' мс')+' · потери '+numeric(p.loss,'%')+' · джиттер '+numeric(p.jitter,' мс'))+
   ' · приём '+flowText[p.rx]+(v.mesh?' · на отправку ':' · отправка ')+flowText[p.tx]);
  for(const link of v.links)if(link.a!==self)lines.push(positionLabel(number(link.a))+' ↔ '+positionLabel(number(link.b))+' · '+
   ({good:'есть связь',poor:'нестабильно',lost:'нет связи',recovering:'восстановление',unknown:'нет данных'})[link.quality]);
  return [...lines,...v.events].join('\n');
 }
 return {start,stop,receive,changed,snapshot,check,manual,text};
};
})();
