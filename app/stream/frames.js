// Keep local video I/O off the UI thread. Only one VideoFrame can be in
// transit to the generator. Drop excess frames instead of queueing latency.
'use strict';
let busy=false,last=null,lastTime=0;
// Provide a fresh frame to a new peer even when Windows stops delivering
// frames for a completely still document.
setInterval(()=>{
  if(!busy&&last&&performance.now()-lastTime>700){
    const copy=new VideoFrame(last,{timestamp:Math.round(performance.now()*1000)});
    postMessage(copy,[copy]);busy=true;lastTime=performance.now();
  }
},500);
onmessage=async ({data})=>{
  if(data==='ready'){busy=false;return;}
  try {
    const res=await fetch('../video-stream',{method:'POST',headers:{'X-Frame-Video':data},cache:'no-store',redirect:'error'});
    if(!res.ok)throw Error();
    postMessage({border:res.headers.get('x-frame-border')==='required'});
    const reader=res.body.getReader();
    const header=new Uint8Array(4);
    let frame=null,offset=0,body=false,width,height;
    for(;;){
      const {value,done}=await reader.read();
      if(done)break;
      let pos=0;
      while(pos<value.length){
        const dst=body?frame:header;
        const n=Math.min(value.length-pos,dst.length-offset);
        dst.set(value.subarray(pos,pos+n),offset);
        pos+=n;offset+=n;
        if(offset<dst.length)continue;
        offset=0;
        if(!body){
          width=header[0]+256*header[1];height=header[2]+256*header[3];
          if(!width||width>2560||width%4||!height||height>1440||height%2)throw Error();
          const size=width*height*1.5;
          if(frame?.length!==size)frame=new Uint8Array(size);
        }else if(!busy){
          const video=new VideoFrame(frame,{format:'NV12',codedWidth:width,codedHeight:height,
            colorSpace:{matrix:'bt709',primaries:'bt709',transfer:'bt709',fullRange:false},
            timestamp:Math.round(performance.now()*1000)});
          last?.close();last=video.clone();lastTime=performance.now();
          postMessage(video,[video]);busy=true;
        }
        body=!body;
      }
    }
  }catch{}
  last?.close();last=null;postMessage(null);
};
