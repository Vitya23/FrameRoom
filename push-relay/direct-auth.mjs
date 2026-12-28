// Worker only. Exchange a signed, single-part custom token at Firebase Auth.
// Neither the custom token nor the refresh token crosses the client boundary.
const endpoint='https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=';
const audience='https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';
const fields=['frMode','frId','frPart','frIndex','frBytes','frUntil','frTarget','frGrant','frReader'];
const encoder=new TextEncoder();
const algorithm={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'};
const hex64=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const invalid=()=>{throw Error('direct_auth');};

function validate(account,apiKey,c){
  if(account?.type!=='service_account'||typeof account.project_id!=='string'||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(account.project_id)||
    typeof account.client_email!=='string'||!/^[^\s@]+@[^\s@]+$/.test(account.client_email)||
    typeof account.private_key!=='string'||typeof apiKey!=='string'||!/^[A-Za-z0-9_-]{1,256}$/.test(apiKey))invalid();
  const put=c.frMode==='put';
  if(Object.keys(c).length!==fields.length||!fields.every(k=>Object.hasOwn(c,k))||
    !put&&c.frMode!=='get'||!hex64(c.frTarget)||!hex64(c.frGrant)||
    typeof c.frId!=='string'||!/^[a-f0-9]{32}$/.test(c.frId)||
    !Number.isInteger(c.frIndex)||c.frIndex<0||c.frIndex>15||
    typeof c.frPart!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}_\d{1,2}$/.test(c.frPart)||
    !c.frPart.endsWith('_'+c.frIndex)||
    !Number.isInteger(c.frBytes)||c.frBytes<29||c.frBytes>524316||
    !Number.isInteger(c.frReader)||(put?c.frReader!==-1:c.frReader<0||c.frReader>2))invalid();
  const left=c.frUntil-Date.now();
  if(!Number.isSafeInteger(c.frUntil)||left<=0||left>(put?40000:20000))invalid();
}

const base64url=b=>btoa(String.fromCharCode(...b)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
const encode=x=>base64url(encoder.encode(JSON.stringify(x)));
const decode=s=>Uint8Array.from(atob(s),v=>v.charCodeAt(0));
function section(s){
  if(!/^[A-Za-z0-9_-]+$/.test(s))invalid();
  const bytes=decode(s.replaceAll('-','+').replaceAll('_','/'));
  if(base64url(bytes)!==s)invalid();
  return bytes;
}

async function sign(account,uid,claims){
  const der=decode(account.private_key.replace(/-----[^-]+-----|\s/g,''));
  const key=await crypto.subtle.importKey('pkcs8',der,algorithm,false,['sign']);
  const iat=Math.floor(Date.now()/1000);
  const header=encode({alg:'RS256',typ:'JWT',kid:account.private_key_id});
  const data=encode({iss:account.client_email,sub:account.client_email,aud:audience,
    iat,exp:Math.min(iat+60,Math.ceil(claims.frUntil/1000)),uid,claims});
  const input=header+'.'+data;
  const signature=await crypto.subtle.sign(algorithm.name,key,encoder.encode(input));
  return input+'.'+base64url(new Uint8Array(signature));
}

// Consistency check only for the fixed HTTPS endpoint's own response.
// Firestore verifies Google's signature. Never accept caller-supplied JWTs here.
function checkResponse(token,project,uid,claims){
  if(typeof token!=='string'||token.length>4096)invalid();
  const segments=token.split('.');
  if(segments.length!==3)invalid();
  const [header,payload]=segments.map(section);
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const h=JSON.parse(decoder.decode(header)),p=JSON.parse(decoder.decode(payload));
  const now=Date.now();
  if(h.alg!=='RS256'||p.aud!==project||p.iss!=='https://securetoken.google.com/'+project||
    p.sub!==uid||p.user_id!==undefined&&p.user_id!==uid||p.firebase?.sign_in_provider!=='custom'||
    !Number.isSafeInteger(p.iat)||Math.abs(p.iat*1000-now)>120000||
    !Number.isSafeInteger(p.exp)||p.exp<=p.iat||p.exp-p.iat>3600||p.exp*1000<claims.frUntil||now>=claims.frUntil||
    fields.some(k=>p[k]!==claims[k])||Object.keys(p).some(k=>k.startsWith('fr')&&!fields.includes(k)))invalid();
  return token;
}

export async function directToken(account,apiKey,claims,fetcher=fetch){
  let timer;
  const controller=new AbortController();
  try{
    // Freeze a snapshot so no asynchronous step can change the requested scope.
    const scope=Object.freeze({...claims});
    validate(account,apiKey,scope);
    const project=account.project_id,uid='fr_'+scope.frTarget;
    const token=await sign(account,uid,scope);
    const timeout=Math.min(5000,scope.frUntil-Date.now());
    if(timeout<=0)invalid();
    const deadline=new Promise((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(Error('direct_auth'));},timeout);
    });
    const exchange=async()=>{
      const res=await fetcher(endpoint+encodeURIComponent(apiKey),{
        method:'POST',redirect:'manual',signal:controller.signal,
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({token,returnSecureToken:true})
      });
      if(res.status!==200)invalid();
      return checkResponse((await res.json()).idToken,project,uid,scope);
    };
    return await Promise.race([exchange(),deadline]);
  }catch{
    controller.abort();
    // Suppress upstream details, including URLs, JWTs and key parsing errors.
    invalid();
  }finally{clearTimeout(timer);}
}
