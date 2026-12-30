'use strict';
// Isolated clock and private message fixtures. No profile, devices or relay.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const read=name=>fs.readFileSync(path.join(__dirname,'../app/lumo',name+'.js'),'utf8');
const prefs={hours:true,quietFrom:'22:00',quietTo:'08:00'},lock={pin:false},share={active:false};
const m={text:'Текст',id:'id',user:1,unread:true,file:{type:'video/mp4'}};
const types=read('messages'),signature=types.slice(types.indexOf(' function imageType(bytes)'),types.indexOf(' function imageType(bytes)')+types.slice(types.indexOf(' function imageType(bytes)')).indexOf('\n }')+3);
const rules=read('noticeCenter').split('if(desktop30){')[0];
const actions=read('noticeActions');
const load=new Function('nativePrefs30','lock','share','m',`
 const SELF=0,desktop30=true,signal={aborted:false},friends=[1],people=[{}, {uid:'peer'}],byUid=new Map([['peer',1]]);
 const rooms={dm1:{kind:'direct',dm:1,messages:[m]}},chatStore={images:['image/png','image/webp','image/gif','image/jpeg'],imageType,writable:()=>true};
 const api={preferences:()=>({deskPreview:true}),security:{snapshot:()=>lock}},capture={state:()=>share};
 const deskAvatar30=(_,peer)=>peer?'avatar':'',deskText30=s=>s||'',nativeNoticeLines30=()=>1;
 ${signature}
 ${rules}
 ${actions}
 return {scheduled:deskScheduled30,silent:deskSilenced30,peers:deskFriends30,media:deskMediaKind30,box:deskPhotoBox30,
  payload:()=>deskPayload30({nid:'temporary',kind:'message',mid:'id',from:'peer',name:'Отправитель',text:m.text},deskCanPreview30())};
`);
const a=load(prefs,lock,share,m);
for(const [h,min,expected] of [[21,59,false],[22,0,true],[1,22,true],[7,59,true],[8,0,false],[12,0,false]])
 assert.equal(a.scheduled(new Date(2026,11,19,h,min)),expected);
prefs.quietFrom='08:00';prefs.quietTo='17:00';
assert(a.scheduled(new Date(2026,11,19,8)));assert(!a.scheduled(new Date(2026,11,19,17)));
prefs.hours=false;
a.peers.set('peer',{calls:true,messages:false});
assert(a.silent('peer','call')&&a.silent('peer','missed')&&!a.silent('peer','message')&&!a.silent('other','call'));
a.peers.set('peer',{until:Date.now()-1});assert(!a.silent('peer','message'));
a.peers.set('peer',{until:Date.now()+10000});assert(a.silent('peer','message'));
assert.equal(a.media(m),'video');assert.equal(a.media({voice:5}),'voice');
assert.equal(a.media({file:{type:'image/png'}}),'photo');assert.equal(a.media({offer:{type:'application/pdf'}}),'file');
assert.equal(a.payload().body,'Видео · Текст');assert(a.payload().canReply);
for(const mode of ['pin','capture']){
 lock.pin=mode==='pin';share.active=mode==='capture';
 const card=a.payload();
 assert(!card.body&&!card.name&&!card.media&&!card.thumb&&!card.noticeAvatar&&!card.canReply&&!card.canRead&&!card.canMute);
}
const photo=fs.readFileSync(path.join(__dirname,'../app/stream/assets/face-3.webp'));
assert(a.box(photo,'image/webp'));assert.equal(a.box(photo,'image/png'),null);
const png=Buffer.alloc(32);png.set([137,80,78,71,13,10,26,10]);
png.writeUInt32BE(1920,16);png.writeUInt32BE(1080,20);
assert.deepEqual(a.box(png,'image/png'),[420,0,1080]);
png.writeUInt32BE(999999,16);assert.equal(a.box(png,'image/png'),null);
console.log('PASS quiet hours boundaries, per-contact exclusions, voice/video labels, thumbnail size guard, PIN and capture privacy');
