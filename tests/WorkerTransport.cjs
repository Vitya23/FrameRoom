'use strict';
// By default, prove that every probe stops in the local parser. The optional
// live run uses one POST per case, no credentials, redirects or automatic retry.
const assert=require('node:assert/strict');
const https=require('node:https');
const {randomBytes}=require('node:crypto');
const sample=randomBytes(525000).toString('base64url');
const cases=[540,1530,540,1530,4096,5652,699241];
function body(n){
 // The leading "!" can never be the beginning of a JSON value. The Worker
 // reads all bytes before JSON.parse and never constructs a Google adapter.
 return '!'+sample.slice(0,n-1);
}
async function local(){
 const {route}=await import('../push-relay/worker.mjs');
 for(const n of new Set(cases)){
  const data=body(n);
  assert.equal(Buffer.byteLength(data),n);
  const req=new Request('https://relay.invalid/v1',{method:'POST',body:data,
   headers:{'Content-Length':String(n),'Content-Type':'application/json'}});
  let touched=false;
  const result=await route(req,{IP_LIMIT:{limit:async()=>({success:true})}},()=>{touched=true;});
  assert.equal(touched,false);
  assert.equal(result.status,n>26624?413:400);
  assert.equal((await result.json()).error,n>26624?'too_large':'invalid');
 }
 console.log('PASS local parser, no storage or notifications');
}
function measure(url,agent,n){
 return new Promise(resolve=>{
  const start=Date.now();
  let stage='connect',done=false;
  const finish=result=>{
   if(done)return;
   done=true;clearTimeout(timer);
   console.log(n,req.reusedSocket?'reused':'fresh',stage,result,Date.now()-start+'ms');
   resolve(result==='expected');
  };
  const req=https.request(url,{method:'POST',agent,headers:{'Content-Length':n,
   'Content-Type':'application/json','Connection':agent?'keep-alive':'close'}},res=>{
   stage='response';
   const expected=n>26624?413:400;
   let data='';
   res.on('data',b=>{if(data.length<256)data+=b.toString('utf8');});
   res.once('error',()=>finish('interrupted'));
   res.once('end',()=>{
    let error;
    try{error=JSON.parse(data).error;}catch{}
    finish(res.statusCode===expected&&error===(n>26624?'too_large':'invalid')?'expected':'HTTP '+res.statusCode);
   });
  });
  const timer=setTimeout(()=>{finish('timeout');req.destroy();},8000);
  req.once('socket',s=>{
   if(s.connecting)s.once('secureConnect',()=>{stage='writing';});
  });
  req.once('finish',()=>{stage='awaiting-response';});
  req.once('error',e=>finish(e.code||'network'));
  req.end(body(n));
 });
}
async function run(){
 await local();
 if(process.argv.length===2)return;
 const origin=process.argv[3];
 assert(process.argv.length===4&&process.argv[2]==='--live'&&
  /^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(origin),'--live https://worker.account.workers.dev');
 const url=new URL('/v1',origin),pool=new https.Agent({keepAlive:true,maxSockets:1});
 try{
  for(const [i,n] of cases.entries()){
   if(!await measure(url,i<2?pool:false,n))process.exitCode=1;
  }
 }finally{pool.destroy();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
