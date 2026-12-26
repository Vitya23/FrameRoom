// Synthetic local receiver for the classic and Lumo integration tests.
// Prepend to the production decoder worker. No LAN sockets or mobile device.
module.exports=`
const mockFetch=async()=>new Response(new ReadableStream({start(controller){
  const ch=new BroadcastChannel('fr-air-test');
  function emit(tag,bytes=new Uint8Array()){
    if(typeof bytes==='string')bytes=new TextEncoder().encode(bytes);
    const buf=new Uint8Array(5+bytes.length);
    buf[0]=tag.charCodeAt(0);
    new DataView(buf.buffer).setUint32(1,bytes.length,true);
    buf.set(bytes,5);
    controller.enqueue(buf.slice(0,3));controller.enqueue(buf.slice(3));
  }
  if(android)emit('Q','TEST-FRAMEROOM-ANDROID-LOCAL');else emit('R');
  ch.onmessage=async({data})=>{
    if(data==='select'){emit('C','0381');return;}
    if(data==='paired'){emit('C');return;}
    if(data==='silent'){emit('M');return;}
    if(data==='bye'){emit('E');return;}
    if(data==='glitch'){
      recover('codec');
      const timer=setInterval(()=>{
        if(stable>1){clearInterval(timer);ch.postMessage('restored');}
      },10);
      return;
    }
    if(data!=='play')return;
    emit('S');
    const canvas=new OffscreenCanvas(1080,1920);
    const ctx=canvas.getContext('2d');
    ctx.scale(3,3);ctx.fillStyle='#23273e';ctx.fillRect(0,0,360,640);
    ctx.fillStyle='#bcfa70';ctx.beginPath();ctx.arc(180,300,85,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#222537';ctx.font='bold 49px Arial';ctx.fillText('FR',146,315);
    ctx.fillStyle='#f4f6ff';ctx.font='bold 21px Arial';ctx.fillText('FrameRoom',118,435);
    ctx.font='16px Arial';ctx.fillText('Тест видео',137,465);
    const encoder=new VideoEncoder({output:chunk=>{
      const bytes=new Uint8Array(chunk.byteLength);chunk.copyTo(bytes);emit(chunk.type==='key'?'K':'V',bytes);
    },error:e=>{throw e;}});
    encoder.configure({codec:'avc1.42002a',width:1080,height:1920,bitrate:4400000,framerate:30,latencyMode:'realtime',avc:{format:'annexb'}});
    let tick=0;
    const pcm=new Int16Array(1920);
    for(let i=0;i<960;i++){pcm[i*2]=pcm[i*2+1]=Math.round(1100*Math.sin(2*Math.PI*500*i/48000));}
    setInterval(()=>emit('A',new Uint8Array(pcm.buffer)),20);
    setInterval(()=>{
      const frame=new VideoFrame(canvas,{timestamp:tick*33333});
      encoder.encode(frame,{keyFrame:tick++%30===0});frame.close();
    },33);
  };
}}),{headers:{'x-frame-receiver':'F012'}});
self.fetch=mockFetch;`;
