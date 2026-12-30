// Frames from the AirPlay helper or the Android TLS receiver. Keep pairing data out of media.
'use strict';
let decoder,config='',primed=false,writing=false,latest,last,time=0,started=false,closed=false;
let retryTimer,failures=0,stable=0,stamp=0;
let android=false,fast=true,gpu=true,firstKey,bytes=0,decoded=0,since=0;
const send=(type,data)=>postMessage({type,data});
setInterval(()=>{
  if(!started||closed)return;
  const now=performance.now(),ms=now-since;
  if(ms<700)return;
  send('stats',{fps:Math.round(1000*decoded/ms),mbps:bytes*0.008/ms});
  bytes=decoded=0;since=now;
},1000);
function end(reason){
  if(closed)return;
  closed=true;clearTimeout(retryTimer);
  if(decoder?.state==='configured')decoder.close();
  latest?.close();last?.close();
  send('end',reason);
  self.close();
}
function output(frame){
  if(closed){frame.close();return;}
  decoded++;firstKey=null;
  clearTimeout(retryTimer);
  if(++stable>90)failures=0;
  if(writing){latest?.close();latest=frame;return;}
  present(frame);
}
function present(frame){
  last?.close();last=frame;time=performance.now();
  publish();
}
function publish(){
  if(writing||closed||!last)return;
  const timestamp=Math.round(performance.now()*1000);
  const frame=new VideoFrame(last,{timestamp});
  writing=true;time=performance.now();
  postMessage({type:'frame',data:frame},[frame]);
}
setInterval(()=>{if(!writing&&last&&performance.now()-time>650)publish();},350);
function recover(reason){
  if(closed)return;
  if(++failures>2)return end(reason);
  clearTimeout(retryTimer);
  retryTimer=setTimeout(()=>end(reason),5500);
  stable=0;primed=false;
  const previous=decoder;
  decoder=null;
  if(previous&&previous.state!=='closed')previous.close();
  latest?.close();last?.close();latest=last=null;
  const cached=firstKey;firstKey=null;
  if(cached&&reason==='codec')decode(cached.data,true,cached.hevc);
}
function decode(data,key,hevc=false){
  let codec=hevc?'hev1.1.6.L153.B0':'',idr=false;
  if(!hevc)for(let i=2;i+1<data.length;i++){
    if(data[i]!==1||data[i-1]||data[i-2])continue;
    const nal=data[i+1]&31;
    if(nal===7&&i+4<data.length)codec='avc1.'+Array.from(data.subarray(i+2,i+5),n=>n.toString(16).padStart(2,'0')).join('');
    if(nal===1||nal===5){idr=nal===5;break;}
  }
  if(codec&&codec!==config){config=codec;primed=false;}
  if(!primed&&(!config||!idr&&!key))return;
  try{
    if(!primed){
      if(decoder&&decoder.state!=='closed')decoder.close();
      const fresh=new VideoDecoder({
        output:frame=>decoder===fresh?output(frame):frame.close(),
        error:()=>{if(decoder===fresh)recover('codec');}
      });
      decoder=fresh;
      firstKey={data,hevc};
      const hardwareAcceleration=failures===1?'no-preference':failures>1&&!hevc?'prefer-software':
        gpu?'prefer-hardware':hevc?'no-preference':'prefer-software';
      decoder.configure({codec:config,optimizeForLatency:fast,hardwareAcceleration});
      send('codec',hevc?'HEVC':'H.264');
      primed=true;
    }
    if(decoder.decodeQueueSize>(fast?14:45))return recover('slow');
    stamp=Math.max(stamp+1,Math.round(performance.now()*1000));
    decoder.decode(new EncodedVideoChunk({type:idr||key?'key':'delta',timestamp:stamp,data}));
  }catch{recover('codec');}
}
const text=new TextDecoder();
function packet(tag,data){
  switch(tag){
    case 82: if(!android)send('ready',receiver);break;
    case 81: if(android&&!started&&data.length<=160)send('qr',text.decode(data));break;
    case 77: if(android&&started)send('silent');break;
    case 87: if(android&&!started)send('device');break;
    case 85: return end('usb');
    case 68: return end('wireless');
    case 66: return end('bridge');
    case 76: return end('lost');
    case 67: if(!android&&!started)send('code',text.decode(data));break;
    case 83: if(started)return end('lost');started=true;since=performance.now();send('connected');break;
    case 80: return end('pairing');
    case 84: return end('timeout');
    case 78: return end('network');
    case 70: return end('codec');
    case 72: case 104: case 75: case 86:
      if(started){bytes+=data.length;decode(data,tag===72||tag===75,tag===72||tag===104);}break;
    case 65: if(started&&data.byteLength%4===0)postMessage({type:'pcm',data:new Int16Array(data.buffer)},[data.buffer]);break;
    case 46: break;
    case 69: return end('stopped');
    default: return end('lost');
  }
}
let receiver;
async function receive(request){
  const res=await fetch('../video-phone',{method:'POST',headers:{'X-Frame-Video':request},cache:'no-store',redirect:'error'});
  receiver=res.headers.get('x-frame-receiver');
  if(!res.ok||(!android&&!/^[0-9A-F]{4}$/.test(receiver)))throw Error();
  const reader=res.body.getReader(),head=new Uint8Array(5),view=new DataView(head.buffer);
  let body=null,off=0;
  while(!closed){
    const {done,value}=await reader.read();
    if(done)break;
    let pos=0;
    while(!closed&&pos<value.length){
      const dst=body||head,n=Math.min(dst.length-off,value.length-pos);
      dst.set(value.subarray(pos,pos+n),off);
      off+=n;pos+=n;
      if(off!==dst.length)continue;
      off=0;
      if(!body){
        const len=view.getUint32(1,true);
        if(len>8388608)throw Error();
        body=new Uint8Array(len);
        if(len)continue;
      }
      packet(head[0],body);body=null;
    }
  }
  end('lost');
}
onmessage=({data})=>{
  if(data?.start){
    android=/^(android|scrcpy)-/.test(data.start);fast=data.fast!==false;gpu=data.gpu!==false;
    receive(data.start).catch(()=>end('lost'));
  }
  else if(data==='ready'){
    writing=false;
    if(latest){const next=latest;latest=null;present(next);}
  }
};
