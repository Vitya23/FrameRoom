// Local Firestore REST double for the real Worker adapter. No network.
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {google} from '../push-relay/google.mjs';
import {route} from '../push-relay/worker.mjs';

export function fixture(){
 const project='fr-offline-cards',root='projects/'+project+'/databases/(default)/documents';
 const url='https://firestore.googleapis.com/v1/';
 const limits={limit:async()=>({success:true})};
 const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
 const env={TARGET_ALLOWLIST:'*',IP_LIMIT:limits,BIND_LIMIT:limits,PUSH_LIMIT:limits,
  GOOGLE_SERVICE_ACCOUNT:JSON.stringify({project_id:project,type:'service_account',client_email:'test@unit.invalid',
   private_key:privateKey.export({format:'pem',type:'pkcs8'})})};
 const docs=new Map(),ops=[],held=[],fcm=[];
 const card=target=>docs.get(root+'/frProfileCardsV1/'+target)?.fields;
 let count=0,large=0;
 async function fetcher(address,init){
  if(address==='https://oauth2.googleapis.com/token')return Response.json({access_token:'test',expires_in:3600});
  if(address.startsWith('https://fcm.googleapis.com/')){
   fcm.push(JSON.parse(init.body));return Response.json({name:'local'});
  }
  assert(address.startsWith(url+root));
  if(address===url+root+':commit'){
   const {writes}=JSON.parse(init.body);
   for(const w of writes){
    const v=docs.get(w.update?.name||w.delete)?.updateTime,c=w.currentDocument;
    if(c&&(c.exists===false?v!==undefined:c.updateTime!==v))
     return Response.json({error:{status:'FAILED_PRECONDITION'}},{status:409});
   }
   for(const w of writes){
    if(w.delete)docs.delete(w.delete);
    else docs.set(w.update.name,{...w.update,updateTime:'r'+ ++count});
   }
   return Response.json({});
  }
  const name=address.slice(url.length).split('?')[0],doc=structuredClone(docs.get(name));
  if(!doc)return new Response(null,{status:404});
  const masks=new URL(address).searchParams.getAll('mask.fieldPaths');
  if(masks.length)for(const k of Object.keys(doc.fields))if(!masks.includes(k))delete doc.fields[k];
  if(doc.fields.body)large++;
  return Response.json(doc);
 }
 const adapter=google(env,fetcher);
 function send(m){
  ops.push(m.op);
  const req=new Request('https://relay.invalid/v1',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(m)});
  return route(req,env,()=>adapter,{waitUntil:p=>held.push(p)}).then(async res=>{
   const body=await res.json();
   return res.status===200?body:{ok:false,error:'http'+res.status};
  });
 }
 return {store:adapter.store,ops,send,docs,card,env,fcm,reads:()=>large};
}
