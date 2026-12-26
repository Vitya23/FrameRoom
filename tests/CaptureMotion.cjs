// Use the real worker and an actual MediaStreamTrackGenerator with a
// synthetic NV12 input. FR_OLD_FRAMES may point at a trusted older worker.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const path=require('node:path');
const assert=require('node:assert/strict');
function mockCapture(){
  self.fetch=async()=>new Response(new ReadableStream({start(out){
    const w=320,h=180,packet=new Uint8Array(4+w*h*1.5);
    packet.set([w&255,w>>8,h&255,h>>8]);packet.fill(128,4+w*h);
    const start=performance.now();
    let n=0;
    function produce(){
      packet.fill(20+(n%200),4,4+w*h);
      out.enqueue(packet.slice());
      setTimeout(produce,Math.max(0,start+(++n)*1000/60-performance.now()));
    }
    produce();
  }}));
  importScripts('frames.js');
}
async function run(){
  const browser=await chromium.launch({
    ...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
    headless:true,args:['--disable-background-networking','--disable-background-timer-throttling']
  });
  try{
    const results=[];
    for(const old of process.env.FR_OLD_FRAMES?[true,false]:[false]){
      const p=await browser.newPage();
      const origin='http://127.0.0.1:57864/';
      const file=old?process.env.FR_OLD_FRAMES:path.resolve(__dirname,'../app/stream/frames.js');
      await p.route('**/*',r=>{
        const url=r.request().url();
        if(url===origin)return r.fulfill({contentType:'text/html',body:'<!doctype html><video autoplay muted></video>'});
        if(url===origin+'mock.js')return r.fulfill({contentType:'text/javascript',body:'('+mockCapture.toString()+')();'});
        if(url===origin+'frames.js')return r.fulfill({contentType:'text/javascript',path:file});
        return r.abort();
      });
      await p.goto(origin);
      const stats=await p.evaluate(async()=>{
        const worker=new Worker('mock.js'),track=new MediaStreamTrackGenerator({kind:'video'});
        const writer=track.writable.getWriter(),video=document.querySelector('video');
        video.srcObject=new MediaStream([track]);
        let writes=0,stamp=-1;
        try{
          return await new Promise((resolve,reject)=>{
            const stop=setTimeout(()=>reject(Error('worker timeout')),12000);
            worker.onerror=e=>reject(Error(e.message));
            worker.onmessage=async({data})=>{
              if(typeof data?.border==='boolean')return;
              try{
                if(!data||data.timestamp<=stamp)throw Error('invalid capture');
                stamp=data.timestamp;
                await writer.write(data);
                if(++writes===10){
                  const since=performance.now(),start=video.getVideoPlaybackQuality().totalVideoFrames;
                  setTimeout(()=>{
                    const dt=(performance.now()-since)/1000;
                    clearTimeout(stop);
                    resolve({writer:+((writes-10)/dt).toFixed(1),
                      player:+((video.getVideoPlaybackQuality().totalVideoFrames-start)/dt).toFixed(1)});
                  },4000);
                }
                setTimeout(()=>worker.postMessage('ready'),20);
              }catch(e){reject(e);}finally{data?.close();}
            };
            worker.postMessage('synthetic');
          });
        }finally{worker.terminate();video.srcObject=null;track.stop();writer.abort().catch(()=>{});}
      });
      console.log(old?'prior worker':'current worker','60 Hz synthetic input, 20 ms delayed writer ACK',stats);
      results.push(stats);
      assert(stats.writer>0&&stats.player>0);
      await p.close();
    }
    if(results.length===2)assert(results[1].writer>results[0].writer,'delayed writer did not recover');
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e.stack);process.exitCode=1;});
