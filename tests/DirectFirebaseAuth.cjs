'use strict';
// No network, real Firebase project or credentials. Both issuers are ephemeral.
const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const {generateKeyPairSync,sign,verify}=require('node:crypto');
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const issuer=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey;
const project='fr-local-fixture',apiKey='demo-test-key';
const account=Object.freeze({type:'service_account',project_id:project,
  client_email:'local@example.invalid',private_key_id:'fixture',
  private_key:privateKey.export({format:'pem',type:'pkcs8'}),
  token_uri:'https://ignored.invalid/path'});
const endpoint='https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key='+apiKey;
const generation='edcda0f0-3eab-465a-a49a-f326bfa34567',target='1'.repeat(64),uid='fr_'+target;
const now=1893456000456;
const scope=(put=true,index=15)=>({frMode:put?'put':'get',frId:'f'.repeat(32),
  frPart:generation+'_'+index,frIndex:index,frBytes:put?524316:29,frUntil:Date.now()+(put?40000:20000),
  frTarget:target,frGrant:'7'.repeat(64),frReader:put?-1:2});
const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const decode=s=>JSON.parse(Buffer.from(s,'base64url').toString('utf8'));
function jwt(claims,patch={},algorithm='RS256'){
  const iat=Math.floor(Date.now()/1000);
  const header=encode({typ:'JWT',kid:'fake-issuer',alg:algorithm});
  const payload=encode({aud:project,iss:'https://securetoken.google.com/'+project,
    sub:uid,user_id:uid,iat,exp:iat+3600,auth_time:iat,
    firebase:{sign_in_provider:'custom'},...claims,...patch});
  const input=header+'.'+payload;
  return input+'.'+sign('RSA-SHA256',Buffer.from(input),issuer).toString('base64url');
}
const success=idToken=>Response.json({idToken,refreshToken:'private-refresh',expiresIn:'3600'});
const reject=p=>assert.rejects(p,e=>e instanceof Error&&e.message==='direct_auth'&&e.cause===undefined);
let directToken;
before(async()=>{({directToken}=await import('../push-relay/direct-auth.mjs'));});

test('sign scoped RS256 custom tokens, exchange at the fixed endpoint and return only the ID token',async t=>{
  t.mock.timers.enable({apis:['Date'],now});
  for(const c of [scope(),scope(false,0),{...scope(false,7),frReader:0},{...scope(false,1),frReader:1}]){
    const expected=jwt(c),calls=[];
    const got=await directToken(account,apiKey,Object.freeze(c),async(url,init)=>{
      calls.push({url,init});return success(expected);
    });
    assert.equal(got,expected);
    assert.equal(calls.length,1);
    const [{url,init}]=calls;
    assert.equal(url,endpoint);
    assert.equal(init.method,'POST');
    assert.equal(init.redirect,'manual');
    assert.equal(init.headers['Content-Type'],'application/json');
    assert(init.signal instanceof AbortSignal);
    const req=JSON.parse(init.body);
    assert.deepEqual(Object.keys(req).sort(),['returnSecureToken','token']);
    assert.equal(req.returnSecureToken,true);
    const parts=req.token.split('.');
    assert.equal(parts.length,3);
    const [header,payload,sig]=parts;
    assert.deepEqual(decode(header),{alg:'RS256',typ:'JWT',kid:account.private_key_id});
    assert(verify('RSA-SHA256',Buffer.from(header+'.'+payload),publicKey,Buffer.from(sig,'base64url')));
    const data=decode(payload);
    assert.equal(data.iss,account.client_email);
    assert.equal(data.sub,data.iss);
    assert.equal(data.aud,'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit');
    assert.equal(data.uid,uid);
    assert.deepEqual(data.claims,c);
    assert.equal(data.iat,Math.floor(now/1000));
    assert(data.exp>data.iat&&data.exp-data.iat<=60&&data.exp<=Math.ceil(c.frUntil/1000));
    assert(!init.body.includes(account.private_key));
  }
});

test('reject malformed scopes and credentials before invoking the exchange',async t=>{
  t.mock.timers.enable({apis:['Date'],now});
  let calls=0;
  const fetcher=async()=>{calls++;throw Error('unreachable');};
  const c=scope();
  for(const patch of [{frMode:'delete'},{frIndex:-1},{frIndex:16},{frIndex:0.5},{frIndex:12},
    {frPart:generation+'_015'},{frPart:generation.toUpperCase()+'_15'},
    {frPart:generation.replace('-465a','-165a')+'_15'},{frPart:'../private_15'},
    {frBytes:28},{frBytes:524317},{frBytes:'29'},{frBytes:30.5},
    {frUntil:now},{frUntil:now+40001},{frUntil:now+0.5},{frReader:0},
    {frId:'A'.repeat(32)},{frTarget:'1'.repeat(63)},{frGrant:'Z'.repeat(64)},{extra:true}])
    await reject(directToken(account,apiKey,{...c,...patch},fetcher));
  for(const patch of [{frReader:-1},{frReader:3},{frReader:0.1},{frUntil:now+20001}])
    await reject(directToken(account,apiKey,{...scope(false),...patch},fetcher));
  const missing={...c};
  delete missing.frGrant;
  await reject(directToken(account,apiKey,missing,fetcher));
  for(const key of ['',undefined,'a&key=other'])await reject(directToken(account,key,c,fetcher));
  for(const patch of [{type:'other'},{client_email:''},{project_id:'x/y'},{private_key:'not a key'}])
    await reject(directToken({...account,...patch},apiKey,c,fetcher));
  assert.equal(calls,0);
});

test('ID token must carry the exact requested identity, project, operation and immutable part scope',async t=>{
  t.mock.timers.enable({apis:['Date'],now});
  const c=scope(false),send=token=>reject(directToken(account,apiKey,c,async()=>success(token)));
  for(const patch of [{aud:'other'},{iss:'https://example.invalid'},{sub:'other'},{user_id:'other'},
    {firebase:{sign_in_provider:'password'}},{firebase:undefined},{iat:0},{exp:Math.floor(now/1000)},
    {exp:Math.floor(now/1000)+3601},{frNewPrivilege:true},...Object.keys(c).map(k=>({[k]:undefined})),
    {frGrant:'a'.repeat(64)},{frMode:'put'},{frIndex:'15'},{frReader:0},{frUntil:c.frUntil+1}])
    await send(jwt(c,patch));
  for(const invalid of [null,{},'','abc','aa.bb.cc.dd',jwt(c)+'.',jwt(c)+'=',jwt(c,{},'none'),
    jwt(c,{oversize:'x'.repeat(4096)})])await send(invalid);
});

test('only status 200 is accepted and all network or parsing errors are sanitized',async()=>{
  for(const status of [201,302,400,403,429,500,503]){
    const c=scope();
    await reject(directToken(account,apiKey,c,async()=>Response.json({idToken:jwt(c),detail:'private'},{status})));
  }
  for(const fetcher of [async()=>{throw Error('private URL, key and token');},
    async()=>new Response('private upstream parse details'),async()=>Response.json({refreshToken:'private'})])
    await reject(directToken(account,apiKey,scope(),fetcher));
});

test('deadline covers response parsing and an unresponsive transport, even if abort is ignored',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now});
  for(const waitBody of [false,true]){
    const c=scope();
    if(waitBody)c.frUntil=Date.now()+700;
    let entered,signal;
    const waiting=new Promise(resolve=>{entered=resolve;});
    const stall=()=>{entered();return new Promise(()=>{});};
    const pending=reject(directToken(account,apiKey,c,async(url,init)=>{
      signal=init.signal;
      return waitBody?{status:200,json:stall}:stall();
    }));
    await waiting;
    const ms=waitBody?700:5000;
    t.mock.timers.tick(ms-1);assert.equal(signal.aborted,false);
    t.mock.timers.tick(1);await pending;
    assert.equal(signal.aborted,true);
  }
});

test('never release a grant that expired during exchange, even with a fresh ID token',async t=>{
  t.mock.timers.enable({apis:['Date'],now});
  const c={...scope(false),frUntil:now+1000};
  await reject(directToken(account,apiKey,c,async()=>{
    t.mock.timers.tick(1000);
    return success(jwt(c));
  }));
});
