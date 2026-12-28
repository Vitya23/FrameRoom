// Only the Worker holds Google credentials. Use Web Crypto for OAuth service
// account assertions and send the resulting short-lived token to fixed hosts.
import {nextExpiry} from './relay.mjs';
const oauth='https://oauth2.googleapis.com/token';
const scopes='https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging';
const encoder=new TextEncoder();
const sessions=new WeakMap();
// Preserve the status for retry decisions without copying Google's response.
const upstream=(operation,res)=>Object.assign(Error(operation),{status:res.status});
const b64url=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const encode=value=>b64url(encoder.encode(JSON.stringify(value)));

async function authorize(account,fetcher){
  const der=account.private_key.replace(/-----[^-]+-----|\s/g,'');
  const key=await crypto.subtle.importKey('pkcs8',Uint8Array.from(atob(der),c=>c.charCodeAt(0)),
    {name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const iat=Math.floor(Date.now()/1000);
  const header=encode({alg:'RS256',typ:'JWT',kid:account.private_key_id});
  const claims=encode({iss:account.client_email,scope:scopes,aud:oauth,iat,exp:iat+3600});
  const payload=header+'.'+claims;
  const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,encoder.encode(payload));
  const reply=await fetcher(oauth,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(5000),
    body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:payload+'.'+b64url(new Uint8Array(signature))})});
  if(!reply.ok)throw upstream('oauth',reply);
  const data=await reply.json();
  if(typeof data.access_token!=='string'||!data.access_token||!Number.isFinite(data.expires_in))throw Error('oauth');
  return {token:data.access_token,expires:(iat+Math.min(data.expires_in,3600)-90)*1000};
}

export function google(env,fetcher=fetch){
  const account=JSON.parse(env.GOOGLE_SERVICE_ACCOUNT);
  const project=account.project_id;
  if(account.type!=='service_account'||typeof project!=='string'||!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project))throw Error('configuration');
  const root='projects/'+project+'/databases/(default)/documents';
  const base='https://firestore.googleapis.com/v1/'+root;
  const collection='frAndroidV1';
  const path=target=>'/'+collection+'/'+target;
  async function request(url,body,deadline){
    let session=sessions.get(env);
    if(!session||session.expires<=Date.now()){
      session=await authorize(account,fetcher);
      sessions.set(env,session);
    }
    if(deadline!==undefined){
      const remaining=deadline-Date.now();
      if(remaining<=0)return null;
      body.message.android.ttl=Math.floor(remaining/1000)+'s';
    }
    const response=await fetcher(url,{
      method:body?'POST':'GET',redirect:'manual',signal:AbortSignal.timeout(5000),
      headers:{Authorization:'Bearer '+session.token,'Content-Type':'application/json'},
      body:body?JSON.stringify(body):undefined
    });
    if(response.status===401&&sessions.get(env)===session)sessions.delete(env);
    return response;
  }
  function parse(d){
    return {target:d.name.split('/').pop(),version:d.updateTime,value:JSON.parse(d.fields.mailbox.stringValue)};
  }
  const store={
    async read(target){
      const res=await request(base+path(target));
      if(res.status===404){await res.body?.cancel();return {value:null,version:null};}
      if(!res.ok)throw upstream('read',res);
      return parse(await res.json());
    },
    async write(target,version,value){
      const name=root+path(target);
      const change=value?{update:{name,fields:{
        mailbox:{stringValue:JSON.stringify(value)},
        gcAt:{integerValue:String(nextExpiry(value))}
      }}}:{delete:name};
      change.currentDocument=version?{updateTime:version}:{exists:false};
      const res=await request(base+':commit',{writes:[change]});
      if(res.ok){await res.body?.cancel();return true;}
      if([400,404,409,412].includes(res.status)){
        const {error}=await res.json();
        if(['ABORTED','ALREADY_EXISTS','FAILED_PRECONDITION','NOT_FOUND'].includes(error?.status))return false;
      }
      throw upstream('write',res);
    },
    async due(now){
      const field={fieldPath:'gcAt'};
      const res=await request(base+':runQuery',{structuredQuery:{
        from:[{collectionId:collection}],
        where:{fieldFilter:{field,op:'LESS_THAN_OR_EQUAL',value:{integerValue:String(now)}}},
        orderBy:[{field,direction:'ASCENDING'}],limit:3
      }});
      if(!res.ok)throw Error('query');
      return (await res.json()).filter(row=>row.document).map(row=>parse(row.document));
    }
  };
  async function notify(token,data,deadline){
    const res=await request('https://fcm.googleapis.com/v1/projects/'+project+'/messages:send',{
      message:{token,data,android:{priority:'HIGH',restricted_package_name:'app.frameroom.companion'}}
    },deadline);
    if(!res)return false;
    if(!res.ok){
      // A generic 404 can also indicate a misconfigured Firebase project.
      // Only FCM's explicit token error authorizes forgetting a registration.
      if(res.status===404){
        const detail=(await res.json())?.error?.details;
        if(Array.isArray(detail)&&detail.some(d=>
           d?.['@type']==='type.googleapis.com/google.firebase.fcm.v1.FcmError'&&
           d.errorCode==='UNREGISTERED'))return 'unregistered';
      }else await res.body?.cancel();
      return false;
    }
    const result=await res.json();
    return typeof result.name==='string'&&result.name.startsWith('projects/'+project+'/messages/');
  }
  return {store,notify};
}
