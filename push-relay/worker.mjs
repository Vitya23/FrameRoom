import {cleanup,Failure,handle} from './relay.mjs';
import {google} from './google.mjs';

const LIMIT=26*1024,PART_LIMIT=704*1024;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const reply=(body,status=200)=>Response.json(body,{status,headers});
const stop=(status,error)=>{throw new Failure(status,error);};

async function body(request){
  const path=new URL(request.url);
  if(path.protocol!=='https:'||path.pathname!=='/v1'||path.search)stop(404,'route');
  if(request.method!=='POST')stop(405,'method');
  // The Android and Windows adapters are native. No webpage or WebView
  // origin is authorized to post directly or read a cross-origin response.
  if(request.headers.has('Origin')||request.headers.has('Sec-Fetch-Site'))stop(403,'denied');
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type')||'')||
     request.headers.has('Content-Encoding'))stop(415,'content_type');
  if(!request.body)stop(400,'invalid');
  const declared=Number(request.headers.get('Content-Length'));
  if(declared>PART_LIMIT)stop(413,'too_large');
  const reader=request.body.getReader();
  let bytes=new Uint8Array(declared>LIMIT?PART_LIMIT:LIMIT);
  let size=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    if(size+value.length>PART_LIMIT){await reader.cancel();stop(413,'too_large');}
    if(size+value.length>bytes.length){
      const large=new Uint8Array(PART_LIMIT);
      large.set(bytes);bytes=large;
    }
    bytes.set(value,size);size+=value.length;
  }
  let message;
  try{message=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size)));}
  catch{if(size>LIMIT)stop(413,'too_large');stop(400,'invalid');}
  const ceiling=message?.op==='mediaPut'?PART_LIMIT:message?.op==='profilePut'?66*1024:LIMIT;
  if(size>ceiling||declared>ceiling)stop(413,'too_large');
  return message;
}

async function limit(binding,key){
  if(!(await binding.limit({key})).success)stop(429,'rate');
}

function failure(e){
  // Keep Google errors, secrets, IPs and stack traces out of both the
  // response and any rejected waitUntil promise.
  if(e instanceof Failure)return reply({ok:false,error:e.message},e.status);
  return reply({ok:false,error:'retry'},503);
}
export async function route(request,env,adapter=google,ctx){
  try{
    const ip=request.headers.get('CF-Connecting-IP')||'local';
    await limit(env.IP_LIMIT,ip);
    const m=await body(request);
    if(m?.op==='bind')await limit(env.BIND_LIMIT,ip);
    if(m?.op==='profilePut')await limit(env.PUSH_LIMIT,'card:'+ip);
    if(['send','mediaStart'].includes(m?.op)&&typeof m.target==='string'&&/^[0-9a-f]{64}$/.test(m.target)){
      // An upload burst must not consume a recipient's call/push allowance.
      await limit(env.PUSH_LIMIT,m.op==='mediaStart'?'media:'+m.target:m.target);
    }
    const {store,notify}=adapter(env);
    const response=handle(m,store,notify,env.TARGET_ALLOWLIST||'',env.BIND_UNTIL)
      .then(result=>reply({ok:true,...result}),failure);
    // Complete writes even when a client exits after submitting its batch.
    // Never schedule a second invocation of handle() or another FCM dispatch.
    if(['send','cancel','desktopPut','desktopAck','mediaStart','mediaPut','mediaAck','profilePut'].includes(m?.op))ctx?.waitUntil(response);
    return response;
  }catch(e){return failure(e);}
}
export default {
  fetch(request,env,ctx){return route(request,env,google,ctx);},
  async scheduled(controller,env){
    try{await cleanup(google(env).store);}
    catch{throw Error('Mailbox cleanup failed');}
  }
};
