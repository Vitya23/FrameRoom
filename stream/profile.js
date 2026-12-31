// Shared local identity and encrypted profile book on Windows and Android.
// The companion credential is stored separately and cannot open this book.
'use strict';
window.createFrameProfiles=function(){
const random=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),x=>x.toString(16).padStart(2,'0')).join('');
const to64=buf=>btoa(String.fromCharCode(...new Uint8Array(buf)));
const decode=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const encoder=new TextEncoder();
const EC={name:'ECDSA',namedCurve:'P-256'},signature={name:'ECDSA',hash:'SHA-256'};
const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)).slice(0,16),x=>x.toString(16).padStart(2,'0')).join('');
const clean=(value,n=25)=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,n):'';
const valid=x=>typeof x==='string'&&/^[0-9a-f]{32}$/.test(x);
// The friend protocol only accepts an opaque, single-frame WebP thumbnail.
// No URLs, animation, colour profiles, EXIF or arbitrary trailing chunks.
const avatarSize=128;
function validAvatar(value){return validStill(value,avatarSize,avatarSize,8192);}
function validStill(value,width,height,limit){
  if(typeof value!=='string'||value.length<40||value.length>limit||value.length%4||
     !/^[A-Za-z0-9+/]+={0,2}$/.test(value))return false;
  try{
    const bytes=decode(value),v=new DataView(bytes.buffer);
    const n=v.getUint32(16,true);
    return v.getUint32(0)===0x52494646&&v.getUint32(4,true)===bytes.length-8&&
      v.getUint32(8)===0x57454250&&v.getUint32(12)===0x56503820&&n+(n%2)===bytes.length-20&&
      !(bytes[20]&1)&&bytes[23]===0x9d&&bytes[24]===1&&bytes[25]===0x2a&&
      v.getUint16(26,true)===width&&v.getUint16(28,true)===height;
  }catch{return false;}
}
// Only these square-cell strips are accepted. The legacy 8 x 96² strip
// remains the pixel ceiling, even for the densest rendition.
const motionSizes=new Map([[8,96],[16,64],[32,48],[64,32]]);
function motionFrames(value,decoded=null){
  if(typeof value!=='string'||value.length<40||value.length>23552)return 0;
  try{
    // Decode only VP8 dimensions on repeated display of a verified card.
    const b=atob(value.slice(32,40)),w=b.charCodeAt(2)+256*b.charCodeAt(3),h=b.charCodeAt(4)+256*b.charCodeAt(5);
    if(decoded&&(decoded.naturalWidth!==w||decoded.naturalHeight!==h))return 0;
    return h&&motionSizes.get(w/h)===h?w/h:0;
  }catch{return 0;}
}
function validMotion(value){
  const count=motionFrames(value),side=motionSizes.get(count);
  return !!count&&validStill(value,side*count,side,23552);
}
// Optional friend-card art consists of two bounded, opaque VP8 stills.
// No remote URLs, animation containers, HTML, CSS, or original files.
function validArt(a){
  return !!a&&typeof a==='object'&&!Array.isArray(a)&&Object.keys(a).length===4&&
    ['none','aurora','orbit','glow','petal'].includes(a.effect)&&
    (a.banner===''||validStill(a.banner,384,128,10240))&&
    (a.motion===''?a.ms===0:Number.isInteger(a.ms)&&a.ms>=640&&a.ms<=4800&&validMotion(a.motion));
}
const archives=window.createFrameBackup({EC,signature,valid,validAvatar,validArt,decode,to64,digest});
function database(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('screen-friends-4',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('identity');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
// Store names, contacts and room settings as one authenticated record.
// Only public identity data and non-exportable CryptoKeys sit outside the envelope.
const storeProfile=(db,value,create,history=[])=>new Promise((resolve,reject)=>{
  const tx=db.transaction('identity','readwrite');
  tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);
  try{
    const table=tx.objectStore('identity');
    if(create)table.add(value,'self');
    else{
      // A save started before a logout must never resurrect the profile or
      // replace a later login for the same account. Legacy records have no nonce.
      const current=table.get('self');
      current.onsuccess=()=>{
        const old=current.result;
        if(!old||old.pendingLogin||old.id!==value.id||old.session!==value.session)return tx.abort();
        table.put(value,'self');
      };
    }
    // An import never replaces an existing identity. Publish the profile,
    // catalog and all encrypted attachments in a single transaction.
    for(const {id,data,iv} of history)table.add({data,iv},(value.session||value.id)+'/'+id);
  }catch(error){tx.abort();reject(error);}
});
// A pending QR import is durable but cannot sign in until its peer switches
// the binding. A displaced installation loses its signing and storage keys.
async function finishSession(identity,action){
  const db=await database();
  try{
    return await new Promise((resolve,reject)=>{
      const tx=db.transaction('identity','readwrite'),table=tx.objectStore('identity');
      const read=table.get('self');
      tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error||Error('Session changed'));
      read.onsuccess=()=>{
        const old=read.result;
        const phoneExit=action==='phoneExit'&&window.frameRoomPwa;
        if(!old||old.id!==identity.id||old.session!==identity.session||
            !!old.pendingLogin!==(action!=='logout'&&!phoneExit))return tx.abort();
        if(action==='activate'){
          delete old.pendingLogin;table.put(old,'self');
        }else{
          table.delete('self');
          // The paired iPhone's imported catalog has its own random session.
          // Never clear a parked identity or its history on explicit sign-out.
          if(action==='abort'||phoneExit&&valid(old.session)){
            const prefix=old.session+'/';
            table.delete(IDBKeyRange.bound(prefix,prefix+'\uffff'));
          }else{
            table.delete((old.session||old.id)+'/private-delivery-v1');
          }
        }
      };
    });
  }finally{db.close();}
}
// Keep the encrypted record, PIN protection, storage keys and history together.
// Moving between slots never overwrites a login. The history keys retain their
// original namespace. Failed or interrupted transactions leave the source intact.
const waitingPhone='iphone-previous-v1';
async function hasWaitingPhone(){
  if(!window.frameRoomPwa)return false;
  const db=await database();
  try{
    return await new Promise((resolve,reject)=>{
      const request=db.transaction('identity').objectStore('identity').count(waitingPhone);
      request.onsuccess=()=>resolve(request.result===1);
      request.onerror=()=>reject(request.error);
    });
  }finally{db.close();}
}
async function movePhone(identity,protectedRecord){
  if(!window.frameRoomPwa||identity!==null&&!valid(identity?.id))throw Error('Phone account unavailable');
  const db=await database();
  try{
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('identity','readwrite'),table=tx.objectStore('identity');
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error||Error('Local profile changed'));
      const from=identity?'self':waitingPhone,to=identity?waitingPhone:'self';
      const read=table.get(from);
      read.onsuccess=()=>{
        const record=read.result;
        if(!record||record.pendingLogin||!valid(record.id)||!record.storageKey||
           identity&&(record.id!==identity.id||record.session!==identity.session))return tx.abort();
        if(protectedRecord&&(!identity||record.id!==protectedRecord.id||
            record.session!==protectedRecord.session||protectedRecord.storageKey!=='locked'||
            !protectedRecord.pinSalt))return tx.abort();
        table.add(protectedRecord||record,to);
        table.delete(from);
      };
    });
  }finally{db.close();}
}
async function seal(identity,json){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(identity.id)},
    identity.storageKey,encoder.encode(json));
  // A PIN-derived key exists in memory only. The public recovery chain
  // belongs to the sealed book so a PIN change cannot drop it.
  const {id,pub,key,storageKey,pinSalt,session}=identity;
  return {id,pub,key,pinSalt,session,storageKey:pinSalt?'locked':storageKey,iv,data};
}
async function unseal(record){
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:encoder.encode(record.id)},
    record.storageKey,record.data);
  return JSON.parse(new TextDecoder().decode(plain));
}
async function saveProfile(identity,json){
  const record=await seal(identity,json);
  const db=await database();
  try{await storeProfile(db,record,false);}finally{db.close();}
}
async function profile(newName,face,avatar,createOnly=false){
  const db=await database();
  const read=()=>new Promise((resolve,reject)=>{
    const req=db.transaction('identity','readonly').objectStore('identity').get('self');
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
  try{
    let old=await read();
    if(old?.pendingLogin&&valid(old.session)){
      await finishSession(old,'abort');
      old=null;
    }
    if(createOnly&&old)throw Error('Profile already exists');
    if(!old&&!newName)return null;
    let identity,book;
    if(old?.pinSalt){
      const unlocked=await window.FrameSafety.unlock(old,unseal);
      book=unlocked.book;
      identity={id:old.id,pub:old.pub,key:old.key,storageKey:unlocked.storageKey,pinSalt:old.pinSalt};
    }else if(old?.storageKey){
      book=await unseal(old);
      identity={id:old.id,pub:old.pub,key:old.key,storageKey:old.storageKey};
    }else{
      // Never replace an existing record if the key is missing or unreadable.
      if(old)throw new Error('Invalid profile');
      const keys=await crypto.subtle.generateKey(EC,false,['sign','verify']);
      const raw=await crypto.subtle.exportKey('raw',keys.publicKey);
      identity={id:await digest(raw),pub:to64(raw),key:keys.privateKey};
      identity.storageKey=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      // Native Windows cards do not use the browser notification permission.
      const cards=window.frameRoomDesktop===true&&!!window.chrome?.webview&&!window.frameRoomAndroid;
      book={name:newName,face,contacts:{},alerts:cards,rooms:[{name:'Кинозал',id:random(10),open:false}]};
      if(avatar)book.avatar=avatar;
      const json=JSON.stringify(book);
      await storeProfile(db,await seal(identity,json),true);
      if(JSON.stringify(await unseal(await read()))!==json)throw new Error('Could not confirm profile');
    }
    if(old?.session)identity.session=old.session;
    if(book.signingTrail!==undefined){
      await archives.verifier(identity.id,identity.pub,book.signingTrail);
      identity.trail=book.signingTrail;
    }
    return {identity,book};
  }finally{db.close();}
}

// Connection code has no use for a profile's local storage or PIN metadata.
function credential({id,pub,key,trail}){return {id,pub,key,trail};}
return {random,to64,decode,encoder,EC,signature,digest,clean,valid,avatarSize,validAvatar,validArt,motionFrames,archives,credential,
  database,storeProfile,finishSession,seal,unseal,saveProfile,profile,hasWaitingPhone,movePhone};
};
