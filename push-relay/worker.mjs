import {cleanup,Failure,handle} from './relay.mjs';
import {google} from './google.mjs';

const LIMIT=26*1024;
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
  if(Number(request.headers.get('Content-Length'))>LIMIT)stop(413,'too_large');
  const reader=request.body.getReader();
  const bytes=new Uint8Array(LIMIT);
  let size=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    if(size+value.length>LIMIT){await reader.cancel();stop(413,'too_large');}
    bytes.set(value,size);size+=value.length;
  }
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(0,size)));}
  catch{stop(400,'invalid');}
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
    if(m?.op==='send'&&typeof m.target==='string'&&/^[0-9a-f]{64}$/.test(m.target)){
      await limit(env.PUSH_LIMIT,m.target);
    }
    const {store,notify}=adapter(env);
    const response=handle(m,store,notify,env.TARGET_ALLOWLIST||'',env.BIND_UNTIL)
      .then(result=>reply({ok:true,...result}),failure);
    // Keep the existing FCM dispatch and final Firestore write alive if the
    // client times out. Never schedule a second invocation of handle().
    if(m?.op==='send'||m?.op==='cancel')ctx?.waitUntil(response);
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
