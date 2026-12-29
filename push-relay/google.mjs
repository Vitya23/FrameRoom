// Only the Worker holds Google credentials. Use Web Crypto for OAuth service
// account assertions and send the resulting short-lived token to fixed hosts.
import {nextExpiry} from './relay.mjs';
import {directToken} from './direct-auth.mjs';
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
  const card=target=>'/frProfileCardsV1/'+target;
  const media='frMediaV1';
  const manifest=id=>'/'+media+'/'+id;
  const part=key=>'/frMediaPartsV1/'+key;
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
  function parseMedia(d){
    const value=JSON.parse(d.fields.data.stringValue);
    // Direct commits only change cursor. Legacy documents have no projection.
    if(d.fields.cursor){
      const cursor=Number(d.fields.cursor.integerValue);
      if(!value.generation||!Number.isInteger(cursor)||cursor<value.next||cursor>Math.ceil(value.size/524288))throw Error('media_cursor');
      value.next=cursor;
    }
    return {id:d.name.split('/').pop(),version:d.updateTime,value};
  }
  async function get(path){
    const res=await request(base+path);
    if(res.status===404){await res.body?.cancel();return null;}
    if(!res.ok)throw upstream('read',res);
    return res.json();
  }
  async function commit(writes){
    const res=await request(base+':commit',{writes});
    if(res.ok){await res.body?.cancel();return true;}
    if([400,404,409,412].includes(res.status)){
      const {error}=await res.json();
      if(['ABORTED','ALREADY_EXISTS','FAILED_PRECONDITION','NOT_FOUND'].includes(error?.status))return false;
    }
    throw upstream('write',res);
  }
  function change(name,version,fields){
    return {...(fields?{update:{name,fields}}:{delete:name}),
      currentDocument:version?{updateTime:version}:{exists:false}};
  }
  async function due(collectionId,now,limit,decode){
    const field={fieldPath:'gcAt'};
    const res=await request(base+':runQuery',{structuredQuery:{
      from:[{collectionId}],
      where:{fieldFilter:{field,op:'LESS_THAN_OR_EQUAL',value:{integerValue:String(now)}}},
      orderBy:[{field,direction:'ASCENDING'}],limit
    }});
    if(!res.ok)throw Error('query');
    return (await res.json()).filter(row=>row.document).map(row=>decode(row.document));
  }
  // Each authorization read retrieves two booleans instead of up to
  // 900 KiB of unrelated ciphertext. Only digests occur in this projection.
  function access(grants){
    const fields={active:{booleanValue:true}};
    for(const hash of grants)fields['g'+hash]={booleanValue:true};
    return {mapValue:{fields}};
  }
  const store={
    async read(target){
      const d=await get(path(target));
      return d?parse(d):{value:null,version:null};
    },
    async write(target,version,value,permit){
      const writes=[change(root+path(target),version,value&&{
        mailbox:{stringValue:JSON.stringify(value)},
        access:access(value.grants),
        gcAt:{integerValue:String(nextExpiry(value))}
      })];
      if(permit!==undefined){
        const name=root+card(target);
        // Installing a new capability clears the previous ciphertext.
        writes.push(permit?{update:{name,fields:{
          permit:{stringValue:permit},revision:{integerValue:'0'}
        }}}:{delete:name});
      }
      return commit(writes);
    },
    async cardRead(target,body){
      const d=await get(card(target)+(body?'':'?mask.fieldPaths=permit&mask.fieldPaths=revision'));
      if(!d)return null;
      const revision=Number(d.fields.revision.integerValue);
      if(!Number.isSafeInteger(revision)||revision<0||!d.updateTime)throw Error('card');
      const result={version:d.updateTime,permit:d.fields.permit.stringValue,revision};
      if(body&&revision)result.body=d.fields.body.stringValue;
      return result;
    },
    async removeOrphan(target){
      const old=await this.cardRead(target,false);
      if(!old)return;
      const box=await get(path(target)+'?mask.fieldPaths=gcAt');
      if(!box&&!await commit([change(root+card(target),old.version,null)]))throw Error('card_conflict');
    },
    async cardWrite(target,version,permit,revision,body){
      if(!version)throw Error('card');
      return commit([change(root+card(target),version,{
        permit:{stringValue:permit},revision:{integerValue:String(revision)},body:{stringValue:body}
      })]);
    },
    due:now=>due(collection,now,3,parse),
    async mediaAccess(target,grantHash){
      const key='g'+grantHash;
      const d=await get(path(target)+'?mask.fieldPaths=access.active&mask.fieldPaths=access.'+key);
      if(!d)return false;
      const fields=d.fields?.access?.mapValue?.fields;
      if(fields?.active?.booleanValue)return fields[key]?.booleanValue===true;
      // Old mailbox. Add only the access projection under a version check.
      // A racing unbind/revocation must win, so retry via the regular path.
      const {value,version}=await store.read(target);
      if(!value?.grants.includes(grantHash))return false;
      if(!await commit([{...change(root+path(target),version,{access:access(value.grants)}),
        updateMask:{fieldPaths:['access']}}]))throw Error('retry');
      return true;
    },
    async mediaRead(id){
      const d=await get(manifest(id));
      return d?parseMedia(d):{id,version:null,value:null};
    },
    async mediaBody(key){
      const bytes=(await get(part(key)))?.fields?.ciphertext?.bytesValue;
      return bytes?.replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    },
    async mediaCommit(changes,{put,remove=[]}={}){
      const writes=changes.map(({id,version,value})=>{
        const fields=value&&{data:{stringValue:JSON.stringify(value)}};
        if(value?.expires)fields.gcAt={integerValue:String(value.expires)};
        if(value?.generation&&!value.done){
          fields.generation={stringValue:value.generation};
          fields.cursor={integerValue:String(value.next)};
          fields.readable={arrayValue:{values:value.readers.map((_,i)=>({booleanValue:!(value.acked&(1<<i))}))}};
        }
        return change(root+manifest(id),version,fields);
      });
      if(put){
        const bytesValue=put.body.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-put.body.length%4)%4);
        writes.push(change(root+part(put.key),null,{ciphertext:{bytesValue}}));
      }
      for(const key of remove)writes.push({delete:root+part(key)});
      return commit(writes);
    },
    mediaDue(now,limit){
      return due(media,now,limit,parseMedia);
    }
  };
  if(env.DIRECT_MEDIA_PROJECT===project&&env.FIREBASE_AUTH_API_KEY){
    store.directTicket=async claims=>({
      project,token:await directToken(account,env.FIREBASE_AUTH_API_KEY,claims,fetcher)
    });
  }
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
