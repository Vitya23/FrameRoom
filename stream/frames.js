// One writer credit and one replaceable, complete NV12 image. Never wait
// for another input frame after the writer acknowledges a slow write.
'use strict';
let started=false,closed=false,busy=false,last=null,lastTime=0,lastStamp=-1;
let pixels=null,spare=null,pending=null;
function stamp(){
  return lastStamp=Math.max(lastStamp+1,Math.round(performance.now()*1000));
}
function clearImages(){
  last?.close();last=null;pending=spare=null;
}
function finish(){
  if(closed)return;
  closed=true;clearInterval(refresh);clearImages();pixels=null;
  postMessage(null);
}
function publish(video){
  busy=true;lastTime=performance.now();
  postMessage(video,[video]);
}
function deliver(bytes,width,height,timestamp){
  // VideoFrame copies this buffer synchronously. Only the frames actually
  // delivered need a VideoFrame allocation or a copy across the worker.
  const video=new VideoFrame(bytes,{format:'NV12',codedWidth:width,codedHeight:height,
    colorSpace:{matrix:'bt709',primaries:'bt709',transfer:'bt709',fullRange:false},timestamp});
  last?.close();last=video.clone();
  publish(video);
}
function complete(width,height){
  const timestamp=stamp();
  if(!busy){deliver(pixels,width,height,timestamp);return;}
  // Rotate buffers rather than copying. The reader may be part way through
  // the next image when 'ready' arrives, so never publish its write buffer.
  const reuse=pending?.bytes||spare;
  pending={bytes:pixels,width,height,timestamp};
  pixels=reuse;spare=null;
  last?.close();last=null;
}
function ready(){
  if(!busy)return;
  busy=false;
  if(!pending)return;
  const {bytes,width,height,timestamp}=pending;
  pending=null;
  deliver(bytes,width,height,timestamp);
  if(pixels)spare=bytes;else pixels=bytes;
}
// Provide a fresh frame to a new peer even when Windows stops delivering
// frames for a completely still document.
const refresh=setInterval(()=>{
  if(!closed&&!busy&&last&&performance.now()-lastTime>700){
    try{publish(new VideoFrame(last,{timestamp:stamp()}));}catch{finish();}
  }
},500);
onmessage=async ({data})=>{
  if(closed)return;
  if(data==='ready'){
    try{ready();}catch{finish();}
    return;
  }
  // Each gallery selection owns a worker and its own single input stream.
  if(started)return;
  started=true;
  try {
    const res=await fetch('../video-stream',{method:'POST',headers:{'X-Frame-Video':data},cache:'no-store',redirect:'error'});
    if(!res.ok)throw Error();
    postMessage({border:res.headers.get('x-frame-border')==='required'});
    const reader=res.body.getReader();
    const header=new Uint8Array(4);
    let offset=0,body=false,width,height;
    while(!closed){
      const {value,done}=await reader.read();
      if(done||closed)break;
      let pos=0;
      while(pos<value.length){
        const dst=body?pixels:header;
        const n=Math.min(value.length-pos,dst.length-offset);
        dst.set(value.subarray(pos,pos+n),offset);
        pos+=n;offset+=n;
        if(offset<dst.length)continue;
        offset=0;
        if(!body){
          const w=header[0]+256*header[1],h=header[2]+256*header[3];
          if(w!==width||h!==height)clearImages();
          width=w;height=h;
          if(!width||width>2560||width%4||!height||height>1440||height%2)throw Error();
          const size=width*height*1.5;
          if(pixels?.length!==size)pixels=new Uint8Array(size);
        }else complete(width,height);
        body=!body;
      }
    }
  }catch{}
  finish();
};
