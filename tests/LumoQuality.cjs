// Exercise the actual Lumo editor and the classic panel's planning/apply path.
// No WebView, hardware, storage, signalling or live media are used.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../app',file),'utf8');
const between=(src,a,b)=>{
 const start=src.indexOf(a),end=src.indexOf(b,start+1);
 assert.ok(start>=0&&end>start,'missing '+a+' .. '+b);
 return src.slice(start,end);
};
const panel=read('stream/panel.js'),share=read('lumo/share.js'),html=read('index.html');
const part=(a,b)=>between(panel,a,b);
const media={};
for(const unit of ['relay-plan','quality','room-media'])new Function('window',read('stream/'+unit+'.js'))(media);
const picks={};
for(const key of ['videoRate','videoBudget','videoCodec']){
 const body=between(html,'<select id="'+key+'"','</select>');
 picks[key]=[...body.matchAll(/<option value="([^"]+)"/g)].map(([,value])=>({value}));
}
function setup({live=false,relay=false,direct=true,rtp=true,call=false,supported=true,viewer=false}={}){
 const state={saved:0,tunes:[],profiles:[],updates:[],fail:false,viewer};
 const panelBridge=new Function('env','media','picks','live','relay','direct','rtp','call','supported',`
 'use strict';
 const window={FrameRelayRtp:{supported:()=>rtp}};
 const {FrameRelayPlan,FrameQuality,FrameMedia}=media;
 const FrameRelay={supported:()=>supported},FrameRelaySettings={casting:()=>relay,hostLimit:()=>40};
 const social={inCall:()=>call,flash(){}};
 const peers=new Map([[1,{}],[2,{}]]),document={querySelector:()=>$('videoMode')};
 const controls={target:{value:'link'},qualityBox:{close(){}}};
 const $=id=>controls[id]??={options:picks[id]??[]};
 const codecPicker=$('videoCodec'),chosen=id=>Number($(id).value),check=(id,v)=>$(id).value=v;
 let previousQuality=null,source={},shareReview=!live,epoch=1,pending=false,editing=false;
 const active=()=>live,busy=()=>editing;
 const node=live?{distributed:relay||direct,directOnly:direct&&!relay,limit:40,connections:peers,profile:{kbits:14000},
  canSetProfile:(profile,cap)=>cap>=2*FrameRelayPlan.required(profile.kbits/1000),
  setProfile:async(profile,cap)=>{env.profiles.push({profile,cap});return !env.fail;},
  updatePublisherMedia:async data=>env.updates.push(data)}:null;
 const render=()=>{},save=()=>env.saved++,tuneCapture=async q=>{
  env.tunes.push(captureProfile(q).height);if(env.rejectTune){env.rejectTune=false;throw Error('tune');}
 };
 const limit=task=>task,hintTracks=()=>{},resetAdaptation=()=>{},resetStats=()=>{},rebalance=()=>{};
 ${part('const videoModes=','function syncCodec(')}
 ${part('const profileRate=','function save()')}
 ${part('const captureProfile=','function bounds(')}
 ${part('function draftSettings','function liveQualityControls')}
 ${part('async function applyLiveQuality','async function tune()')}
 ${part('const adaptive=','function budgetText(')}
 ${part('function profile(level','function rebalance()')}
 ${part('function shareQualityInfo','async function resetSelection()')}
 restoreQuality({videoMode:'balanced',height:1440,fps:60,fast:true,videoBudget:'auto',videoRate:'profile',
   auto:true,steady:false,priority60:false,fixedGame:false,previousQuality:null,videoCodec:'auto'});
 if(live)liveSettings=readQuality();
 return {quality:shareQuality,qualityInfo:shareQualityInfo,settings,state:()=>({active:live,busy:busy(),quality:settings().videoMode,since:1})};
 `)(state,media,picks,live,relay,direct,rtp,call,supported);
 const editor=new Function('capture','env',`
 'use strict';
 const SELF=0,S={},dialog={},shareDisposed=false;
 const stream=()=>({host:env.viewer?1:0}),watcher={info:()=>({engine:'Web',dimensions:'1280×720',fps:'60',delay:'20 мс'})};
 const icon=()=>'',actions=()=>'',esc=String,clearSources=()=>{},render=()=>{},layoutShare=()=>{};
 const menu=(b,body)=>env.menu=body,option=(a,l)=>a+' '+l;
 const present=(key,title,body)=>{S.dialog=key;env.body=body;},dismiss=()=>S.dialog=null,toast=text=>env.toast=text;
 const showShare=()=>S.dialog='share';
 const controls={},$=id=>controls[id]??={options:[{}],classList:{toggle(){}}};
 const $$=id=>id==='[data-video]'?['height','fps','videoRate','videoBudget','videoCodec','steady','auto','priority60','fast'].map(k=>{
  const t=$('#frVideo-'+k);t.dataset={video:k};t.type=['auto','priority60','fast'].includes(k)?'checkbox':'select-one';return t;
 }):[];
 let draft=capture.state().active?null:{quality:'balanced',selected:true,edit:false};
 ${between(share,'const shareModes=','const capture=')}
 ${between(share,'let qualityEditor=null','function shareInput(t)')}
 return {open:editStreamQuality,apply:applyStreamQuality,quick:quickShareQuality,menu:settings=>shareQualityMenu({},settings),
  preset(mode){const control=$('#frVideoPreset');control.value=mode;control.onchange();},
  get:field=>$('#frVideo-'+field),get note(){return $('#frVideoFeedback').textContent;},
  get submit(){return $('#submit');},get dialog(){return S.dialog;},get draft(){return draft;},
  change(field,value){const t=this.get(field);t.value=String(value);t.checked=!!value;changeQualityField(t);}};
 `)(panelBridge,state);
 return {state,editor,bridge:panelBridge};
}
async function main(){
 assert.match(read('lumo/media30.js'),/act\('quality'/);
 assert.match(share,/ib\('streamSettings','Settings'/);
 const picker=setup();
 picker.editor.open();picker.editor.preset('economy');
 assert.equal(picker.editor.get('height').value,'720');
 assert.equal(picker.bridge.settings().videoMode,'balanced');
 assert.equal(picker.state.saved,0);
 await picker.editor.apply();
 assert.equal(picker.editor.draft.quality,'economy');
 const before=setup();
 const {editor:e,bridge:b,state:s}=before;
 e.open();
 assert.equal(e.dialog,'streamQuality');
 for(const field of ['height','fps','videoRate','videoBudget','videoCodec','auto','steady','priority60','fast'])
  assert.ok(s.body.includes('data-video="'+field+'"'));
 assert.equal(e.get('auto').checked,true);
 assert.equal(e.get('videoRate').disabled,true);
 e.change('auto',false);e.change('height',1440);e.change('videoRate',22000);e.change('videoBudget',10);
 assert.equal(e.submit.disabled,true);
 assert.match(e.note,/зрителя/);
 await e.apply();
 assert.equal(s.saved,0);
 e.change('videoBudget',40);e.change('videoCodec','hevc');e.change('priority60',true);
 assert.equal(e.submit.disabled,false);
 assert.equal(b.settings().videoMode,'balanced');
 s.rejectTune=true;
 await e.apply();
 assert.equal(e.dialog,'streamQuality');
 assert.match(e.note,/Источник/);
 assert.deepEqual(s.tunes,[1440,1080]);
 assert.equal(b.settings().videoMode,'balanced');
 await e.apply();
 assert.equal(b.settings().videoMode,'manual');
 assert.equal(e.draft.plan.videoCodec,'hevc');
 assert.equal(e.draft.plan.steady,true);
 assert.equal(e.draft.plan.priority60,true);
 assert.equal(e.dialog,'share');
 assert.equal(s.saved,1);
 assert.throws(()=>b.qualityInfo({...b.settings(),height:3456}));
 assert.throws(()=>b.qualityInfo({...b.settings(),videoBudget:'-1'}));
 assert.throws(()=>b.qualityInfo({...b.settings(),videoRate:'999999'}));
 const host=setup({live:true});
 host.editor.menu(false);assert.match(host.state.menu,/setquality/);
 host.editor.open();
 assert.equal(host.editor.get('videoCodec').disabled,true);
 assert.equal(host.editor.get('steady').disabled,true);
 host.editor.change('auto',false);host.editor.change('height',720);host.editor.change('fps',30);
 host.editor.change('videoRate',6800);host.editor.change('videoBudget',10);
 assert.match(host.editor.note,/всех зрителей/);
 await host.editor.apply();
 assert.equal(host.state.profiles.length,0);
 host.editor.change('videoBudget',20);
 host.state.fail=true;
 await host.editor.apply();
 assert.match(host.editor.note,/прежними настройками/);
 assert.equal(host.bridge.settings().videoMode,'balanced');
 host.state.fail=false;await host.editor.apply();
 assert.equal(host.editor.dialog,null);
 const applied=host.state.profiles.at(-1);
 assert.equal(applied.profile.videoCodec,'auto');
 assert.equal(applied.profile.fps,30);assert.equal(applied.profile.height,720);
 assert.equal(applied.profile.kbits,6800);assert.equal(applied.cap,20);
 host.editor.open();host.editor.change('fps',60);host.editor.change('auto',true);await host.editor.apply();
 assert.equal(host.bridge.settings().videoMode,'economy');
 assert.equal(host.state.profiles.at(-1).profile.adaptiveQuality,true);
 await host.editor.quick('cinema');
 assert.equal(host.bridge.settings().videoMode,'cinema');
 const legacy=setup({live:true,direct:false});
 legacy.editor.open();legacy.editor.change('height',720);legacy.editor.change('fps',30);
 await legacy.editor.apply();
 assert.equal(legacy.state.updates[0].videoOnly,true);
 assert.equal(legacy.state.updates[0].adaptive,true);
 assert.equal(legacy.state.updates[0].profile.fps,30);
 const distributed=setup({live:true,relay:true});
 distributed.editor.open();
 assert.equal(distributed.editor.get('videoRate').disabled,true);
 assert.equal(distributed.editor.get('videoBudget').disabled,true);
 assert.equal(distributed.editor.get('auto').disabled,true);
 distributed.editor.change('height',720);await distributed.editor.apply();
 assert.equal(distributed.state.profiles[0].profile.kbits,14000);
 assert.equal(distributed.state.profiles[0].cap,40);
 const noWC=setup({supported:false});
 noWC.editor.open();assert.equal(noWC.editor.get('steady').disabled,true);
 assert.equal(noWC.editor.get('steady').value,'no');
 assert.equal(setup({relay:true,call:true}).bridge.qualityInfo().relay,false);
 const viewer=setup({live:true,viewer:true});
 viewer.editor.open();assert.equal(viewer.editor.dialog,undefined);
 viewer.editor.menu(false);assert.doesNotMatch(viewer.state.menu,/setquality|shareEngine/);
 viewer.editor.menu(true);assert.match(viewer.state.menu,/shareEngine/);
 await viewer.editor.quick('cinema');
 assert.equal(viewer.state.profiles.length,0);
 console.log('Lumo quality OK: picker, direct, WebRTC, relay, call, viewer, validation and rollback.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
