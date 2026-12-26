// Run with node tests/FramePacing.cjs. Virtual time, synthetic NV12 only.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const worker=fs.readFileSync(path.resolve(__dirname,'../app/stream/frames.js'),'utf8');
function image(value,width=8,height=4){
  const data=new Uint8Array(4+width*height*1.5).fill(value);
  data.set([width&255,width>>8,height&255,height>>8]);
  return data;
}
async function start(){
  let now=0,read,timer,stops=0,buffers=0,open=0,fetches=0;
  const sent=[],metadata=[];
  class Bytes extends Uint8Array{
    constructor(n){super(n);if(n>4)buffers++;}
  }
  class Frame{
    constructor(input,opts={}){
      if(input instanceof Frame){
        assert(!input.closed);this.w=input.w;this.h=input.h;this.value=input.value;
      }else{
        assert.equal(opts.format,'NV12');
        this.w=opts.codedWidth;this.h=opts.codedHeight;
        assert.equal(input.length,this.w*this.h*1.5);
        this.value=input[0];assert(input.every(b=>b===this.value),'partial or overwritten frame');
      }
      this.ts=opts.timestamp??input.ts;this.closed=false;open++;
    }
    clone(){return new Frame(this);}
    close(){if(!this.closed){this.closed=true;open--;}}
  }
  const sandbox={
    Uint8Array:Bytes,VideoFrame:Frame,onmessage:null,
    performance:{now:()=>now},
    setInterval(fn){timer=fn;return 1;},clearInterval(){timer=null;},
    fetch:async()=>{
      fetches++;
      return {ok:true,headers:{get:()=>null},body:{getReader:()=>({
        read:()=>new Promise(resolve=>{read=resolve;})
      })}};
    },
    postMessage(msg,transfer){
      if(msg===null){stops++;return;}
      if(!(msg instanceof Frame)){metadata.push(msg);return;}
      assert.equal(transfer[0],msg);assert(!msg.closed);
      const {w,h,value,ts}=msg;
      sent.push({w,h,value,ts,at:now});
      msg.close(); // transfer ownership to the simulated consumer
    }
  };
  vm.runInNewContext(worker,sandbox,{filename:'frames.js'});
  const settle=()=>new Promise(resolve=>setImmediate(resolve));
  const signal=data=>sandbox.onmessage({data});
  const main=signal('synthetic-1');
  await settle();
  assert.equal(metadata.length,1);
  await signal('synthetic-2');assert.equal(fetches,1);
  async function feed(at,value){
    now=at;assert(read,'worker must still be reading');
    const accept=read;read=null;
    accept({value,done:!value});await settle();
  }
  return {
    sent,feed,ack:async at=>{now=at;await signal('ready');},
    tick:at=>{now=at;timer?.();},
    get buffers(){return buffers;},
    async end(){
      if(read)await feed(now+1,null);
      await main;
      const n=sent.length;await signal('ready');await signal('synthetic-3');
      assert.equal(sent.length,n);assert.equal(fetches,1);assert.equal(stops,1);
      assert.equal(open,0);assert.equal(timer,null);
      for(let i=1;i<n;i++)assert(sent[i].ts>sent[i-1].ts,'non-monotonic stamp');
    }
  };
}
async function pacing(ms){
  const s=await start();
  let ack=Infinity;
  for(let i=0;i<600;i++){
    const at=i*1000/60;
    while(ack<=at){
      const before=s.sent.length;
      await s.ack(ack);
      ack=s.sent.length>before?ack+ms:Infinity;
    }
    const before=s.sent.length;
    await s.feed(at,image(i%251));
    if(s.sent.length>before)ack=at+ms;
  }
  while(ack<10000){
    const before=s.sent.length;
    await s.ack(ack);
    ack=s.sent.length>before?ack+ms:Infinity;
  }
  assert(Math.abs(s.sent.length-Math.min(600,10000/ms))<=1);
  assert(s.buffers<=2,'unbounded raw allocations');
  for(const {at,ts} of s.sent)assert(at-ts/1000<16.67,'old frame replayed');
  console.log('60 fps input, writer ACK '+ms+' ms, output '+s.sent.length/10+' fps');
  await s.end();
}
async function run(){
  for(const ms of [1,16,16.8,18,20,24,31,34,42])await pacing(ms);
  const s=await start();
  await s.ack(0);await s.feed(0,image(1));await s.feed(1,image(2));await s.feed(2,image(3));
  s.tick(1000);assert.deepEqual(s.sent.map(f=>f.value),[1]);
  // The write ACK arrives partway through a future image.
  const f=image(4);
  await s.feed(1001,f.subarray(0,17));
  await s.ack(1002);
  assert.equal(s.sent.at(-1).ts,2000);assert.equal(s.sent.at(-1).value,3);
  await s.feed(1003,f.subarray(17));
  await s.ack(1005);await s.ack(1010);
  s.tick(1200);assert.equal(s.sent.length,3);
  s.tick(2000);assert.deepEqual(s.sent.map(f=>f.value),[1,3,4,4]);
  assert.equal(s.sent.at(-1).ts,2000000);
  await s.feed(2000,image(5));await s.ack(2000);
  assert.equal(s.sent.at(-1).ts,2000001);
  await s.feed(2001,image(6));
  // Equal payload length, new dimensions. Never repeat the old shape.
  const rotated=image(7,4,8);
  await s.feed(2002,rotated.subarray(0,2));await s.feed(2003,rotated.subarray(2,5));
  await s.ack(2004);s.tick(3000);assert.equal(s.sent.at(-1).value,5);
  await s.feed(3001,rotated.subarray(5));
  assert.deepEqual(s.sent.at(-1),{value:7,w:4,h:8,ts:3001000,at:3001});
  const big=image(8,16,8),final=image(9,16,8);
  await s.feed(3002,new Uint8Array([...big,...final]));
  await s.ack(3003);assert.equal(s.sent.at(-1).value,9);
  await s.feed(3004,image(10,16,8));await s.end();
  assert.equal(s.sent.at(-1).value,9,'pending image leaked after EOF');
  const invalid=await start();
  await invalid.feed(1,image(12));await invalid.feed(2,image(13));
  await invalid.feed(3,new Uint8Array([0,0,0,0]));await invalid.end();
  assert.equal(invalid.sent.length,1);
  console.log('Fragmentation, resize, idle refresh, slow writer, monotonic timing and shutdown OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
