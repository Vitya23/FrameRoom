'use strict';
// Synthetic group membership. No profiles, remote requests or device APIs.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
async function run(){
 const root=path.resolve(__dirname,'../app/lumo');
 const ids=['0','1','2','3'].map(n=>n.repeat(32));
 const [me,sender,member,late]=ids,tag='e'.repeat(32),address=me+':'+'a'.repeat(32);
 const m={user:1,id:tag,targets:[me,member],text:'https://youtu.be/ABC_1234-xy'};
 const r={kind:'group',people:[1,2,3],messages:[m]},packets=[],peers=new Map();
 let task,cache,relay=false,mesh=false;
 for(const id of ids)peers.set(id,{path:{bufferedAmount:0},send:b=>packets.push({id,b})});
 const api={videoPeer:(id,actual)=>!relay&&(!actual||actual===peers.get(id).path)?peers.get(id):undefined};
 const ctx=vm.createContext({api,rooms:{room:r},SELF:0,signal:{aborted:false},meshOnly:false,meshRoom:()=>mesh,
  URL,URLSearchParams,atob,btoa,TextEncoder,TextDecoder,clearTimeout:()=>{},setTimeout:f=>{task=f;return 1;}});
 const js=f=>fs.readFileSync(path.join(root,f),'utf8');
 vm.runInContext(js('video-links.js').split('const videoLinks30=')[0]+js('video-previews.js'),ctx);
 ctx.videoLinks30={resolve:ctx.createVideoResolver30(fs.readFileSync(path.join(root,'../../src/ChatVideo.rules'),'utf8'))};
 for(const url of ['https://vimeo.com/123/abcdef1234','https://vk.com/video-12_34?access_key=abcd','https://cdn.discordapp.com/x.webm',
  'https://rutube.ru/video/'+'a'.repeat(32)+'/?p=secret'])assert.equal(ctx.publicVideo30(ctx.videoLinks30.resolve(url)),undefined);
 const args={self:()=>me,uid:i=>ids[i],friend:id=>ids.includes(id),valid:id=>/^[0-9a-f]{32}$/.test(id),writable:()=>true,
  owner:()=>me,address:()=>address,lookup:a=>a===address?'room':'',index:id=>ids.indexOf(id),busy:()=>false,repaint(){},
  localData:async(k,v)=>v===undefined?cache:cache=v};
 const store=ctx.createPosterStore30(args);await store.restore();
 // A minimal frame header, never sent to a decoder in this policy test.
 const bytes=Buffer.alloc(40);bytes.write('RIFF');bytes.writeUInt32LE(32,4);bytes.write('WEBPVP8 ',8);
 bytes.writeUInt32LE(20,16);bytes.set([0x9d,1,0x2a],23);bytes.writeUInt16LE(384,26);bytes.writeUInt16LE(216,28);
 const pic=bytes.toString('base64'),p={op:'videoPoster',a:address,tag,author:sender,title:'Канал',pic};
 const reply={path:peers.get(sender).path};
 const send=(b,id=sender,path=reply)=>store.receive(id,b,path);
 send(p,member,{path:peers.get(member).path});send(p,sender,{path:{}});send({...p,a:'bad'});send({...p,title:'a\u202Eb'});
 send({...p,pic:'data:text/html;base64,AAAA'});send({...p,pic:pic.slice(0,-5)});
 mesh=true;send(p);mesh=false;relay=true;send(p);relay=false;
 assert.equal(cache,undefined);assert.equal(task,undefined);
 send(p);await new Promise(r=>setImmediate(r));
 assert.ok(cache);assert.equal(packets[0].b.op,'videoPosterSaved');
 relay=true;task();assert.equal(packets.length,1,'no TURN');
 relay=false;r.people=[1,3];store.wake();task();assert.equal(packets.length,1,'neither removed nor late member');
 r.people=[1,2,3];store.wake();task();
 assert.equal(packets.length,2);assert.equal(packets[1].id,member);
 assert.equal(packets[1].b.pic,pic);assert.equal(packets[1].b.title,p.title);
 assert.deepEqual(Object.keys(packets[1].b).sort(),['a','author','op','pic','tag','title']);
 console.log('PASS poster policy: private links, invalid images and titles, wrong rooms, paths and senders, Mesh, TURN, removed and late group members');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
