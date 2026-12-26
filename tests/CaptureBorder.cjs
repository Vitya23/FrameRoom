// Exercise gallery source changes using only synthetic tracks and fake host replies.
'use strict';
const assert=require('node:assert/strict'),vm=require('node:vm');
const script=require('node:fs').readFileSync(require.resolve('../app/stream/gallery.js'),'utf8');
const stored=new Map(),opened=[],changed=[];
const localStorage={getItem:k=>stored.get(k)??null,setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)};
function setup(){
  const page={window:{},location:{origin:'http://127.0.0.1:4455'},localStorage,
    AbortSignal,AbortController,setTimeout,clearTimeout,clearInterval,
    MutationObserver:class{observe(){}},document:{getElementById:id=>({id})},
    VideoFrame:class{close(){}},
    MediaStreamTrackGenerator:class{
      writable={getWriter:()=>({write:async()=>{},abort:async()=>{}})};
      stop(){}
    },
    MediaStream:class{constructor([track]){this.track=track;}},
    Worker:class{
      terminate(){this.ended=true;}
      postMessage(key){
        if(key==='ready')return;
        opened.push(key);
        queueMicrotask(()=>{
          if(key.startsWith('bad.'))return this.onmessage({data:null});
          this.onmessage({data:{border:key.endsWith('.on')}});
          this.onmessage({data:new page.VideoFrame()});
        });
      }
    },
    fetch:async(path,options)=>{
      assert.equal(path,'./video-border');
      const key=options.headers['X-Frame-Video'];
      if(key==='support')return {json:async()=>({supported:true,compatibility:true})};
      changed.push(key);return {json:async()=>({actual:key.endsWith('.on')?1:0})};
    }};
  page.window=page;
  vm.runInNewContext(script,page);
  const api=page.window.FrameSources;
  const pick=id=>api.open({id},'window',{height:{max:1080},frameRate:{max:60}},new AbortController().signal);
  return {api,pick,border:api.border};
}
(async()=>{
  const {api,pick,border}=setup();await border.check();
  assert.equal(border.state().mode,'auto');
  const original=await pick('one');
  await border.set('off',''); // upcoming selection only
  const replacement=await pick('two');
  assert.deepEqual(changed,[]);
  assert.deepEqual(opened,['one.108060.off','two.108060.strict']);
  await border.set('on','two');
  assert.equal(border.state('one').actual,false);
  assert.equal(border.state('two').actual,true);
  await border.set('off','two');
  assert.deepEqual(changed,['two.on','two.strict']);
  api.info(replacement.track).close();
  await assert.rejects(pick('bad'),/noBorder/);
  assert.equal(border.state('one').actual,false);
  api.info(original.track).close();
  const fresh=setup();await fresh.border.check();
  const other=await fresh.pick('three');
  assert.equal(opened.at(-1),'three.108060.strict');
  fresh.api.info(other.track).close();
  await fresh.border.set('auto','');
  assert.equal(setup().border.state().mode,'auto');
  console.log('Capture border OK: auto, explicit off, source swaps, failed preview, previous source preserved, reload');
})().catch(e=>{console.error(e);process.exitCode=1;});
