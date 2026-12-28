'use strict';
// Real WebView script + a deterministic port. Only synthetic bytes are used.
const assert=require('node:assert/strict'),vm=require('node:vm');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{spawnSync}=require('node:child_process');
const root=path.join(__dirname,'../mobile-android'),max=8*1024**3,step=12288;
async function exercise(){
 const window=new EventTarget(),document=new EventTarget(),sent=[],timers=new Set(),userActivation={isActive:false};
 document.hasFocus=()=>true;
 const port={postMessage(raw){assert.ok(raw.length<=40000);sent.push(JSON.parse(raw));}};
 vm.runInNewContext(fs.readFileSync(path.join(root,'android-port.js'),'utf8'),{
  window,document,top:window,location:{href:'https://appassets.androidplatform.net/'},navigator:{userActivation},
  Uint8Array,DOMException,btoa,Event,CustomEvent,setTimeout(f){timers.add(f);return f;},clearTimeout(f){timers.delete(f);}
 });
 const api=window.FrameAndroid,open=size=>api.channelDownload('Тест.bin',size);
 const take=op=>{const packet=sent.shift();assert.equal(packet?.op,op);return packet;};
 const recv=m=>port.onmessage({data:JSON.stringify(m)});
 const ack=(id,state,offset)=>recv({type:'channelSaved',id,state,offset});
 window.dispatchEvent(Object.assign(new Event('message'),{data:'FrameRoomCompanion/1',ports:[port]}));
 await assert.rejects(open(1));userActivation.isActive=true;
 for(const n of [0,-1,1.5,'1',max+1,NaN])await assert.rejects(open(n));
 assert.equal(sent.length,0);
 const first=open(max),big=take('channelOpen');
 assert.equal(big.size,max);let opened=false;first.then(()=>opened=true,()=>{});
 ack(big.id+1,'opened',0);await Promise.resolve();assert.equal(opened,false);
 ack(big.id,'failed',0);await assert.rejects(first);take('channelAbort');
 const chosen=open(step+1),{id}=take('channelOpen');
 await assert.rejects(open(1));await assert.rejects(api.save(new Blob(['small']),'small'));
 ack(id,'opened',0);const writer=await chosen;userActivation.isActive=false;
 await assert.rejects(writer.close());
 for(const bad of [new Uint8Array(1),new Uint8Array(step+1),new Int8Array(step)])await assert.rejects(writer.write(bad));
 const bytes=new Uint8Array(step).fill(255),write=writer.write(bytes),packet=take('channelWrite');
 assert.equal(packet.offset,0);assert.equal(packet.chunk.length,16384);assert.deepEqual(Buffer.from(packet.chunk,'base64'),Buffer.from(bytes));
 await assert.rejects(writer.write(bytes));await assert.rejects(writer.close());
 ack(id,'written',step);await write;
 const tail=writer.write(Uint8Array.of(42)),last=take('channelWrite');
 assert.equal(last.offset,step);assert.equal(last.chunk,'Kg==');ack(id,'written',step+1);await tail;
 await assert.rejects(writer.write(Uint8Array.of(42)));
 let done=false;const close=writer.close().then(()=>done=true);
 assert.equal(take('channelClose').offset,step+1);await Promise.resolve();assert.equal(done,false);
 ack(id,'closed',step+1);await close;await writer.abort();await assert.rejects(writer.close());
 userActivation.isActive=true;
 for(const problem of ['offset','cancel','timeout','pagehide','failed']){
  const start=open(1),{id}=take('channelOpen');ack(id,'opened',0);const file=await start;
  const pending=assert.rejects(file.write(Uint8Array.of(1)));take('channelWrite');
  if(problem==='cancel'){
   const abort=file.abort();ack(id,'written',1);ack(id,'aborted',1);await abort;
  }else if(problem==='timeout')[...timers][0]();
  else if(problem==='pagehide')window.dispatchEvent(new Event('pagehide'));
  else ack(id,problem==='offset'?'written':'failed',0);
  await pending;assert.equal(take('channelAbort').id,id);
  await assert.rejects(file.close());await file.abort();assert.equal(timers.size,0);
 }
 // Ordinary exports retain their 24 KiB blocks and separate acknowledgements.
 const blob=new Blob([new Uint8Array(24577).fill(255)]),saved=api.save(blob,'sample.wav');
 const legacy=take('saveFile');assert.equal(legacy.size,blob.size);await assert.rejects(open(1));
 for(const offset of [0,24576]){
  recv({type:'fileNext',id:legacy.id});await new Promise(resolve=>setImmediate(resolve));
  const block=take('fileChunk');assert.equal(block.offset,offset);assert.equal(Buffer.from(block.chunk,'base64').length,offset?1:24576);
 }
 recv({type:'saved',id:legacy.id,ok:true});await saved;
 assert.equal(sent.length,0);assert.equal(timers.size,0);
 console.log('PASS Android port: SAF, 8 GiB bound, ordered writes, close, cancellation, errors, ordinary Blob saves');
}
function compile(){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'fr-channel-save-'));
 const jar=process.env.ANDROID_JAR||path.resolve(__dirname,'../../work/mobile-sdk/platform/android-35/android.jar');
 const javac=process.env.JAVA_HOME?path.join(process.env.JAVA_HOME,'bin','javac'):'javac';
 const stub=(name,src)=>{const f=path.join(tmp,name+'.java');fs.writeFileSync(f,src);return f;};
 try{
  const files=[path.join(root,'src','FullMedia.java'),
   stub('RoomTransport','package app.frameroom.mesh; public class RoomTransport {public static org.json.JSONObject event(String type,Object... fields){return null;}}'),
   stub('Main','package app.frameroom.companion; class Main extends android.app.Activity {boolean interactive(){return true;} void gesture(java.util.function.Consumer<Boolean> done){done.accept(true);}}'),
   stub('DisplayShare','package app.frameroom.companion; class DisplayShare {'+
    'interface Frames {void image(String s);void stopped();} static void start(Main m,android.content.Intent i,Session s){}'+
    'static class Session {Session(Frames f,boolean a){} boolean closed,audio; java.util.concurrent.atomic.AtomicBoolean waiting; void end(){} void audioChanged(boolean a){} }}')];
  const result=spawnSync(javac,['--release','11','-encoding','UTF-8','-cp',jar,'-d',tmp,...files],{windowsHide:true,stdio:'inherit',timeout:30000});
  if(result.error)throw result.error;
  assert.equal(result.status,0);console.log('PASS FullMedia compiles against Android API');
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
exercise().then(compile).catch(e=>{console.error(e);process.exitCode=1;});
