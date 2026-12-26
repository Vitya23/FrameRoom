// Test-only origin intercepted by DesktopPreview.cs. No live account or devices.
(()=>{
'use strict';
window.frameRoomPreview=window.frameRoomCapture=true;
const web=window.chrome.webview,id='0123456789abcdef0123456789abcdef';
const shared=__SHARED__;
localStorage.setItem('frameroom.showCaptureBorder.v1','true');
localStorage.setItem('show-friend.settings.v2',JSON.stringify({videoMode:'manual',height:1080,fps:60,
  auto:false,steady:true,videoRate:'2700',videoCodec:'h264'}));
const send=m=>web.postMessage('test '+m);
window.WebSocket=class extends EventTarget{close(){}send(){}};
window.EventSource=class extends EventTarget{close(){}};
// Run the production packet parser in a worker. Only fetch is replaced,
// so neither the worker nor the page contacts an existing FrameRoom host.
if(!shared){
  const RealWorker=window.Worker;
  function transport(){
    let body;
    self.addEventListener('message',e=>{
      if(!(e.data instanceof ArrayBuffer))return;
      e.stopImmediatePropagation();body.enqueue(new Uint8Array(e.data));
    });
    self.fetch=async(url,options)=>{
      if(url!=='../video-stream')throw Error('unexpected request');
      const stream=new ReadableStream({start(c){body=c;}});
      postMessage({start:options.headers['X-Frame-Video']});
      return new Response(stream,{headers:{'X-Frame-Border':'required'}});
    };
  }
  window.Worker=class extends RealWorker{
    constructor(url,options){
      if(url!=='stream/frames.js'){super(url,options);return;}
      const code=new Blob(['('+transport.toString()+')();\n',atob('__FRAMES__')],{type:'text/javascript'});
      const src=URL.createObjectURL(code);
      super(src);URL.revokeObjectURL(src);
      this.addEventListener('message',e=>{
        if(e.data?.start){e.stopImmediatePropagation();web.postMessage('start-test '+e.data.start);}
      });
      web.addEventListener('message',({data})=>{
        if(typeof data!=='string'||!data.startsWith('test-pixels '))return;
        const pixels=Uint8Array.from(atob(data.slice(12)),c=>c.charCodeAt(0));
        this.postMessage(pixels.buffer,[pixels.buffer]);
      });
    }
  };
}
window.fetch=async(url,options)=>{
  if(url==='./video-list')return Response.json({supported:true,items:[{id,title:'FrameRoom test',app:'Display',width:320,height:180}]});
  if(url==='./video-stream'&&options.headers['X-Frame-Video'].startsWith(id+'.')&&options.headers['X-Frame-Video'].endsWith('.shared')){
    web.postMessage('start-test '+options.headers['X-Frame-Video']);return new Response(new ReadableStream({}));
  }
  if(url==='./video-border')return Response.json({supported:true,compatibility:false});
  if(url==='./version')return Response.json({current:'2.2.2'});
  return new Response(null,{status:403});
};
window.addEventListener('error',e=>send('js '+e.message+' '+e.lineno));
const $=id=>document.getElementById(id);
const wait=t=>new Promise(resolve=>setTimeout(resolve,t));
const until=async(f,name)=>{
  for(let i=0;i<100;i++){if(f())return;await wait(40);}
  throw Error(name+' state='+document.body.dataset.state+' '+$('alert').textContent);
};
web.addEventListener('message',({data})=>{if(typeof data==='string'&&data.startsWith('fr-preview '))send(data);});
window.addEventListener('load',async()=>{
  try{
    const v=$('video'),box=$('preview'),engine=$('previewEngine');
    const meta=()=>FrameSources.info(v.srcObject?.getVideoTracks()[0]);
    const info=()=>JSON.stringify({stage:document.body.dataset.state,viewport:[innerWidth,innerHeight],rect:box.getBoundingClientRect(),hidden:document.hidden,cover:!$('cover').hidden,visible:!box.closest('[hidden]'),veil:!$('veil').hidden,paused:v.paused,shared:meta()?.shared,tag:engine?.textContent,tagHidden:engine?.hidden});
    const native=()=>engine&&!engine.hidden&&engine.textContent.trim()==='D3D11'&&engine.getClientRects().length>0&&
      getComputedStyle(engine).visibility==='visible'&&box.classList.contains('native-preview')&&v.paused;
    const visible=async phase=>{
      await until(native,'No D3D11 at '+phase+' '+info());
      await wait(750);
      send('visible '+phase+' '+info());
      if(!native()||meta()?.shared!==shared)throw Error('Wrong transport or indicator at '+phase);
    };
    const covered=phase=>{
      if($('cover').hidden||box.classList.contains('native-preview')||!engine.hidden)throw Error('Not hidden at '+phase+' '+info());
      send('hidden '+phase+' '+info());
    };
    await wait(350);$('tabPeople').click();$('nick').value='PreviewTest';$('createUser').click();
    await until(()=>$('meName').textContent.includes('PreviewTest'),'profile');
    $('tabCast').click();$('showDisplay').click();$('whoNext').click();$('useScreen').click();
    await until(()=>document.querySelector('#sourceCards button'),'gallery');
    $('screenAudio').checked=false;
    document.querySelector('#sourceCards button').click();
    await until(()=>document.body.dataset.state==='ready'&&!$('primary').disabled,'ready');
    await visible('selection');
    if($('quickRate').hidden||!$('quickRateText').textContent.includes('2,7')||
       !$('useProfileRate').textContent.includes('14')||$('videoRate').value!=='2700')throw Error('Manual rate not shown');
    $('useProfileRate').click();
    if(!$('quickRate').hidden||$('videoRate').value!=='profile')throw Error('Profile rate not restored');
    $('primary').click();
    await until(()=>document.body.dataset.state==='live','live');
    await wait(300);covered('live');
    $('reveal').click();await visible('first');
    for(let i=0;i<2;i++){
      $('hidePreview').click();await wait(i?50:350);
      covered('repeat'+i);
      $('hidePreview').click();await visible('repeat'+i);
    }
    send('done');
  }catch(e){send('error '+e.message+' '+e.stack);}
});
})();
