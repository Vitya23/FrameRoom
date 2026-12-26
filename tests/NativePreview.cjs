// In-memory desktop preview. No HWND, network, real source or device.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../app/stream/native-preview.js'),'utf8');
const hooks={},sent=[],timers=new Set();
const listen=(k,f)=>{hooks[k]=f;};
const web={addEventListener:listen,postMessage:m=>sent.push(m)};
const window={chrome:{webview:web},frameRoomPreview:true,addEventListener:listen,devicePixelRatio:1.5};
const location={origin:'https://example.invalid'};
vm.runInNewContext(source,{window,location});assert(!window.FrameNativePreview);
location.origin='http://127.0.0.1:57861';
const classes=new Set(),dialogs=[];
const rect={top:20,left:10,right:650,width:640,height:360,bottom:380};
let hidden=false;
const preview={classList:{add:k=>classes.add(k),remove:k=>classes.delete(k)},closest:()=>hidden,
  querySelector:()=>({getBoundingClientRect:()=>({bottom:60})}),getBoundingClientRect:()=>rect};
const stream=Object.freeze({track:'fixed'});
let plays=0;
const video={addEventListener:listen,paused:false,srcObject:stream,
  pause(){this.paused=true;},async play(){++plays;this.paused=false;}};
const engine={hidden:true,addEventListener:listen,setAttribute(){}};
const elements={preview,video,previewEngine:engine,cover:{hidden:true},veil:{hidden:true},
  liveAudience:{getBoundingClientRect:()=>({bottom:58})},
  broadcastControls:{getBoundingClientRect:()=>({top:332,height:40})}};
const document={getElementById:id=>elements[id],querySelectorAll:()=>dialogs,addEventListener:listen};
class Observer{constructor(f){hooks.layout=f;}observe(){}}
vm.runInNewContext(source,{window,location,document,innerWidth:1000,innerHeight:800,
  MutationObserver:Observer,ResizeObserver:Observer,setTimeout:f=>{timers.add(f);return f;},clearTimeout:f=>timers.delete(f)});
const {sync,clear}=window.FrameNativePreview;
const item=(c,mode='window')=>({id:c.repeat(32),mode,shared:true});
const a=item('a','monitor'),b=item('b'),c=item('c');
const reply=(s,msg)=>hooks.message({data:'fr-preview '+(s?s.id+' ':'')+msg});
const last=(s,op)=>assert.equal(sent.at(-1),'fr-preview '+s.id+' '+op);
const place='place 15 96 960 396 0 0';
for(const info of [null,{...a,shared:undefined},item('z'),item('c','browser'),item('c','phone')])sync(info,false);
reply(null,'minimized');assert(!video.paused);reply(null,'restored');
sync(a,true);
assert.equal(sent.length,0);
sync(a,false);last(a,place);
assert.equal(engine.textContent,'…');
hooks.layout();hooks.scroll();assert.equal(sent.length,1);
reply(a,'ready');assert(video.paused);assert(classes.has('native-preview'));
assert(!engine.hidden&&engine.disabled);assert.equal(engine.textContent,'D3D11');
assert.equal(timers.size,0);
sync(b,false);last(b,place);assert.equal(sent.at(-2),'fr-preview '+a.id+' hide');
reply(a,'ready');reply(a,'error');last(b,place);assert(!classes.size);
reply(b,'ready');assert(classes.size);
const count=plays;
reply(null,'minimized');last(b,'hide');assert(!classes.size);
hooks.resize();sync(b,false);assert.equal(plays,count);
reply(null,'restored');last(b,place);reply(b,'ready');
dialogs.push({contains:()=>false});hooks.layout();last(b,'hide');
dialogs.pop();hooks.layout();last(b,place);reply(b,'ready');
hidden=true;hooks.layout();last(b,'hide');
hidden=false;hooks.layout();last(b,place);
reply(b,'error');last(b,'hide');assert(!video.paused);
assert(!engine.hidden&&!engine.disabled);assert.equal(engine.textContent,'Web ↻');
sync(b,false);last(b,'hide');
hooks.click();last(b,place);reply(b,'ready');assert.equal(engine.textContent,'D3D11');
reply(b,'error');sync(null,true);assert(engine.hidden);
sync(b,false);last(b,place);reply(b,'ready');
sync(c,false);last(c,place);reply(c,'ready');
sync(null,false);last(c,'hide');assert(!video.paused&&engine.hidden); // crop or non-native source
sync({...a,shared:false},false);last(a,place);
for(const f of timers)f();
last(a,'hide');reply(a,'ready');assert(!classes.size);
assert.equal(engine.textContent,'Web ↻');assert.match(engine.title,/первого кадра/);
hooks.resize();last(a,'hide');
sync(a,true);assert(engine.hidden);
sync(a,false);last(a,place);reply(a,'ready');assert.equal(engine.textContent,'D3D11');
sync(c,false);clear();last(c,'hide');
assert.equal(timers.size,0);assert.equal(video.srcObject,stream);
console.log('Native preview source checks, controls, cover, switch, stale events, minimize, modal and fallback OK');
