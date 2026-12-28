// Stats describe this app's probe protocol only. Don't present payload
// counters as wire usage or unreturned probes as a network packet-loss rate.
const emptyStats=()=>({rtt:null,jitter:null,missed:0,sent:0,received:0,rx:0,tx:0});
const emptyFile=()=>({state:'idle',progress:0,ms:0});
const blockSize=256*1024,partSize=8192,hashOf=async data=>hex(await crypto.subtle.digest('SHA-256',data));
function diagnostics(view,push,onLost,invalid){
 const sent=new Map(),samples=[],enc=new TextEncoder();
 let stopped=false,outbound=null,inbound=null,tick,first=performance.now(),alive=first;
 let schedule=first,count=0;
 const stats=view.stats=emptyStats();
 function write(packet,probe=false){
  if(stopped)return false;
  const json=JSON.stringify(packet);
  if(!push(json,probe))return false;
  stats.tx+=enc.encode(json).length;
  return true;
 }
 function stop(){
  stopped=true;clearInterval(tick);sent.clear();
  if(outbound){clearTimeout(outbound.timer);view.file.state='error';}
  outbound=inbound=null;
 }
 function drive(){
  if(stopped)return;
  const t=performance.now();
  for(const [seq,start] of sent)if(t-start>=5000){stats.missed++;sent.delete(seq);}
  if(outbound&&t-outbound.start>30000){
   clearTimeout(outbound.timer);outbound=null;view.file.state='error';
  }
  if(inbound&&t-inbound.start>30000)inbound=null;
  if(t-alive>17000){onLost();return;}
  const next=++count;
  sent.set(next,t);
  if(write({t:'ping',n:next},true))stats.sent++;
  else sent.delete(next);
  publish();
 }
 function acknowledge(id){
  const start=sent.get(id);
  if(start===undefined)return;
  sent.delete(id);
  const dt=performance.now()-start;
  if(dt>5000){stats.missed++;return;}
  stats.received++;samples.push(dt);
  if(samples.length>10)samples.shift();
  stats.rtt=round(samples.reduce((sum,d)=>sum+d,0)/samples.length);
  if(samples.length>1){
   let change=0;
   for(let i=1;i<samples.length;i++)change+=Math.abs(samples[i]-samples[i-1]);
   stats.jitter=round(change/(samples.length-1));
  }
  publish();
 }
 const textOf=v=>typeof v==='string'&&v.length<=400?v.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim():'';
 function append(mine,text){
  view.messages.push({mine,text,at:Date.now()});
  if(view.messages.length>40)view.messages.shift();
  publish();
 }
 function send(value){
  const text=textOf(value);
  if(!text||!write({t:'text',text}))return false;
  append(true,text);return true;
 }
 async function testFile(){
  if(stopped||outbound)return;
  const bytes=new Uint8Array(blockSize),id=nonce();
  for(let i=0;i<blockSize;i+=65536)crypto.getRandomValues(bytes.subarray(i,i+65536));
  const job=outbound={id,start:performance.now(),offset:0};
  view.file={state:'running',progress:0,ms:0};publish();
  try{
   job.digest=await hashOf(bytes);
   if(stopped||job!==outbound)return;
   function sendNext(){
    if(stopped||job!==outbound)return;
    // Hidden WebViews can defer each timer by a second or longer. Pace
    // four bounded batches rather than scheduling 32 separate timers.
    const limit=Math.min(blockSize,job.offset+8*partSize);
    while(job.offset<limit){
     const offset=job.offset;
     const ok=write({t:'block',id,index:offset/partSize,bytes:encode(bytes.subarray(offset,offset+partSize))});
     if(!ok){
      if(!stopped){view.file.state='error';outbound=null;publish();}
      return;
     }
     job.offset+=partSize;
    }
    view.file.progress=Math.min(99,Math.floor(job.offset*100/blockSize));
    if(job.offset<blockSize)job.timer=setTimeout(sendNext,view.route==='tls'?150:50);
    publish();
   }
   sendNext();
  }catch{if(!stopped){view.file.state='error';outbound=null;publish();}}
 }
 async function receive(json,isProbe){
  if(stopped)return;
  if(typeof json!=='string'||json.length>14000)return invalid();
  // Limit event volume and the amount of buffered data per authenticated session.
  const t=performance.now();
  if(t-schedule>1000){schedule=t;budget=0;}
  if(++budget>300)return invalid();
  const p=JSON.parse(json);
  stats.rx+=enc.encode(json).length;
  if(isProbe!==undefined&&isProbe!==(p.t==='ping'||p.t==='pong'))return invalid();
  alive=t;
  switch(p.t){
   case 'ping':
   case 'pong':
    if(!Number.isSafeInteger(p.n)||p.n<1)return invalid();
    if(p.t==='ping')write({t:'pong',n:p.n},true);
    else acknowledge(p.n);
    break;
   case 'text':{
    const text=textOf(p.text);
    if(!text)return invalid();
    append(false,text);break;
   }
   case 'block':{
    if(!idOk(p.id)||!Number.isInteger(p.index)||p.index<0||p.index>=blockSize/partSize||
        typeof p.bytes!=='string'||p.bytes.length!==10923)return invalid();
    if(p.index===0)inbound={id:p.id,index:0,start:t,data:new Uint8Array(blockSize)};
    if(!inbound||inbound.id!==p.id||inbound.index!==p.index)return invalid();
    const part=decode(p.bytes);
    if(part.length!==partSize)return invalid();
    inbound.data.set(part,p.index*partSize);inbound.index++;
    if(inbound.index===blockSize/partSize){
     const data=inbound.data;inbound=null;
     const digest=await hashOf(data);
     if(!stopped){write({t:'receipt',id:p.id,digest});publish();}
    }
    break;
   }
   case 'receipt':
    if(!outbound||p.id!==outbound.id)return;
    if(outbound.offset!==blockSize||outbound.digest!==p.digest)view.file.state='error';
    else view.file={state:'ok',progress:100,ms:Math.max(1,Math.round(t-outbound.start))};
    clearTimeout(outbound.timer);outbound=null;publish();break;
   default:invalid();
  }
 }
 let budget=0;
 tick=setInterval(drive,1000);
 queueMicrotask(drive);
 return {stop,receive,send,testFile};
}
