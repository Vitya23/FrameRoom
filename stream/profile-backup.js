// Offline recovery. No local signing key is exported or made extractable.
// Each archive authorizes a new signing key for the same public profile.
// The current key may be a successor itself after a previous recovery.
'use strict';
window.createFrameBackup=function({EC,signature,valid,validAvatar,validArt,decode,to64,digest}){
  const text=new TextEncoder(),subtle=crypto.subtle;
  const bytes=n=>crypto.getRandomValues(new Uint8Array(n));
  const fail=message=>{throw Object.assign(Error('Profile backup'),{userMessage:message});};
  const check=ok=>{if(!ok)throw Error('Invalid profile backup');};
  const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
  function binary(value,size){
    check(typeof value==='string'&&value.length===4*Math.ceil(size/3));
    const b=decode(value);
    check(b.length===size&&to64(b)===value);
    return b;
  }
  const authorization=(id,parent,child)=>text.encode(JSON.stringify(['FrameRoom/profile/recovery/v1',id,parent,child]));
  // Bound work on the unauthenticated hello path. Only *restoring* a
  // backup adds a generation. Creating another snapshot has no such cost.
  const generations=32;
  async function verifier(id,pub,trail){
    const raw=binary(pub,65);
    check(raw[0]===4&&await digest(raw)===id);
    let key=await subtle.importKey('raw',raw,EC,false,['verify']);
    if(trail===undefined)return key;
    check(Array.isArray(trail)&&trail.length>0&&trail.length<=generations);
    for(const link of trail){
      check(object(link));
      const next=binary(link.pub,65);
      check(next[0]===4&&await subtle.verify(signature,key,binary(link.sig,64),authorization(id,pub,link.pub)));
      pub=link.pub;
      key=await subtle.importKey('raw',next,EC,false,['verify']);
    }
    return key;
  }
  const wrapping=iv=>({name:'AES-GCM',iv,additionalData:text.encode('FrameRoom/profile/signing-key/v1')});
  async function successor(me,key){
    const trail=me.trail||[];
    if(trail.length>=generations)fail('Достигнут предел последовательных переносов профиля. Сохраните текущие данные.');
    const keys=await subtle.generateKey(EC,true,['sign','verify']);
    const pub=to64(await subtle.exportKey('raw',keys.publicKey)),iv=bytes(12);
    const parent=trail.at(-1)?.pub||me.pub;
    const sig=to64(await subtle.sign(signature,me.key,authorization(me.id,parent,pub)));
    const wrapped=await subtle.wrapKey('pkcs8',keys.privateKey,key,wrapping(iv));
    return {pub:me.pub,trail:[...trail,{pub,sig}],iv:to64(iv),wrapped:to64(wrapped)};
  }
  async function unwrap(s,key){
    check(object(s)&&Array.isArray(s.trail)&&typeof s.wrapped==='string'&&s.wrapped.length<512);
    const id=await digest(binary(s.pub,65));
    const verifierKey=await verifier(id,s.pub,s.trail);
    const privateKey=await subtle.unwrapKey('pkcs8',decode(s.wrapped),key,wrapping(binary(s.iv,12)),EC,false,['sign']);
    const challenge=bytes(32);
    check(await subtle.verify(signature,verifierKey,await subtle.sign(signature,privateKey,challenge),challenge));
    return {id,pub:s.pub,trail:s.trail.map(({pub,sig})=>({pub,sig})),key:privateKey};
  }
  // Treat even a decryptable file as untrusted. A stranger can create
  // an archive and offer it with a matching recovery key.
  const face=n=>n===undefined||Number.isInteger(n)&&n>=0&&n<16;
  function validateBook(book,id){
    const name=x=>typeof x==='string'&&x.length<=64&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(x);
    check(object(book)&&name(book.name)&&book.name.trim()&&face(book.face)&&object(book.contacts));
    check(book.avatar===undefined||validAvatar(book.avatar));
    check(book.profileArt===undefined||validArt(book.profileArt)&&(!book.profileArt.motion||!!book.avatar));
    check(Array.isArray(book.rooms)&&book.rooms.every(r=>object(r)&&name(r.name)&&
      typeof r.id==='string'&&/^[0-9a-f]{20}$/.test(r.id)&&
      (r.theme===undefined||['sunset','city','planet'].includes(r.theme))&&
      (r.voice===undefined||typeof r.voice==='boolean')&&typeof r.open==='boolean'));
    for(const [uid,r] of Object.entries(book.contacts)){
      check(valid(uid)&&uid!==id&&object(r)&&['sent','incoming','friend','blocked','declined'].includes(r.state));
      check(r.name===undefined||name(r.name));
      check(r.state!=='friend'||r.name);
      check(face(r.face)&&(r.avatar===undefined||validAvatar(r.avatar)));
      check(r.ticket===undefined||valid(r.ticket));
    }
    check(book.presence===undefined||['online','away','dnd','invisible'].includes(book.presence));
    check(book.events===undefined||Array.isArray(book.events)&&book.events.length<=100&&
      book.events.every(e=>object(e)&&typeof e.action==='string'&&typeof e.detail==='string'&&Number.isSafeInteger(e.time)));
    check(book.callLog===undefined||Array.isArray(book.callLog)&&book.callLog.length<=100&&
      book.callLog.every(e=>object(e)&&typeof e.type==='string'&&Number.isSafeInteger(e.at)));
    check(book.appearance===undefined||object(book.appearance));
    check(book.playbackLevels===undefined||Array.isArray(book.playbackLevels)&&book.playbackLevels.every(object));
    return binary(book.chatSecret,32);
  }
  // v1: magic, little-endian encrypted manifest length, IV, sealed manifest,
  // then the original encrypted chat records. Their exact order, sizes,
  // IVs and ciphertext hashes are authenticated by the manifest.
  const magic=text.encode('FRBACKUP\x01'),headerLength=magic.length+4+12;
  const maxManifest=16*1024*1024,maxData=192*1024*1024;
  const aes=header=>({name:'AES-GCM',iv:header.subarray(-12),additionalData:header});
  const hash=async data=>to64(await subtle.digest('SHA-256',data));
  function normalize(value){return value.replace(/[\s-]/g,'').toUpperCase();}
  async function archiveKey(value){
    const code=normalize(value);
    if(!/^[0-9A-F]{64}$/.test(code))fail('Введите ключ восстановления полностью. В нём 64 знака без дефисов.');
    const data=Uint8Array.from(code.match(/../g),pair=>parseInt(pair,16));
    try{return await subtle.importKey('raw',data,'AES-GCM',false,['encrypt','decrypt','wrapKey','unwrapKey']);}
    finally{data.fill(0);}
  }
  function parse(data){
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data),(name,value)=>{
      check(!['__proto__','prototype','constructor'].includes(name));return value;
    });
  }
  async function pack(me,book,relayOnly,records,code){
    validateBook(book,me.id);
    const key=await archiveKey(code),signer=await successor(me,key);
    await unwrap(signer,key);
    let total=0;
    const files=[];
    for(const {id,iv,data} of records){
      total+=data.byteLength;
      if(total>maxData)fail('История превышает 192 МБ. Копия не создана.');
      files.push({id,iv:to64(iv),length:data.byteLength,hash:await hash(data)});
    }
    const body=text.encode(JSON.stringify({signer,book,relayOnly,files,created:Date.now()}));
    if(body.length+16>maxManifest)fail('Профиль слишком большой. Копия не создана.');
    const header=new Uint8Array(headerLength);
    header.set(magic);header.set(bytes(12),headerLength-12);
    new DataView(header.buffer).setUint32(magic.length,body.length+16,true);
    const manifest=await subtle.encrypt(aes(header),key,body);
    return new Blob([header,manifest,...records.map(r=>r.data)],{type:'application/octet-stream'});
  }
  async function read(file,code){
    if(!(file instanceof Blob)||file.size<headerLength+16||file.size>headerLength+maxManifest+maxData)
      fail('Проверьте размер и формат файла FrameRoom.');
    const header=new Uint8Array(await file.slice(0,headerLength).arrayBuffer());
    if(!magic.every((v,i)=>header[i]===v))fail('Выберите файл .frbackup поддерживаемой версии.');
    const length=new DataView(header.buffer).getUint32(magic.length,true);
    let cursor=headerLength+length;
    check(length>=16&&length<=maxManifest&&cursor<=file.size&&file.size-cursor<=maxData);
    const key=await archiveKey(code);
    const manifest=await file.slice(headerLength,cursor).arrayBuffer();
    const {signer,book,relayOnly,created,files}=parse(await subtle.decrypt(aes(header),key,manifest));
    check(typeof relayOnly==='boolean'&&Number.isSafeInteger(created)&&created>0&&created<8640000000000000);
    const identity=await unwrap(signer,key);
    const secret=validateBook(book,identity.id);
    check(Array.isArray(files)&&files.length<=100000);
    const records=[],seen=new Set();
    for(const f of files){
      check(object(f)&&typeof f.id==='string'&&f.id.length<=128&&!seen.has(f.id));
      check(Number.isSafeInteger(f.length)&&f.length>=16&&cursor+f.length<=file.size);
      seen.add(f.id);
      const data=await file.slice(cursor,cursor+f.length).arrayBuffer();
      check(await hash(data)===f.hash);
      records.push({id:f.id,iv:binary(f.iv,12),data});
      cursor+=f.length;
    }
    check(cursor===file.size);
    return {identity,book,relayOnly,created,records,secret};
  }
  return {verifier,pack,read,normalize,fail};
};
