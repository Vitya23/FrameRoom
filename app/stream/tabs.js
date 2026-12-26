// Optional extension: only tabs explicitly offered by the user from the
// toolbar while this particular picker is open. Normal browser picker remains.
window.FrameTabs=(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const extension='ikpdhagaflfbdepkafoiongmlafpopen';
  const audio=new WeakMap(),video=new WeakSet();
  const panel=$('tabOffers'),cards=$('offeredTabs');
  let active=null;
  function hide(){
    const prev=active;
    active=null;panel.hidden=true;cards.replaceChildren();
    if(!prev)return;
    clearInterval(prev.heartbeat);
    if(!prev.take)prev.port?.disconnect();
  }
  function mode(online){
    $('addonHelp').hidden=online;$('addonReady').hidden=!online;
  }
  function remove(entry,key){
    const card=entry.offers.get(key);
    if(card){card.remove();entry.offers.delete(key);}
  }
  function show(slot,select){
    if(slot===active?.slot)return;
    hide();
    if(!slot||document.body.classList.contains('desktop-preview'))return;
    $(slot).append(panel);panel.hidden=false;mode(false);
    const entry=active={slot,offers:new Map()};
    if(location.hostname!=='127.0.0.1'||!window.chrome?.runtime?.connect)return;
    try{
      const port=entry.port=chrome.runtime.connect(extension,{name:'source'});
      port.onDisconnect.addListener(()=>{
        void chrome.runtime.lastError;
        entry.take?.finish(null);
        if(entry===active){mode(false);cards.replaceChildren();clearInterval(entry.heartbeat);}
      });
      port.onMessage.addListener(msg=>{
        if(msg.type==='result'&&entry.take?.key===msg.key)return entry.take.finish(msg.id);
        if(entry!==active)return;
        if(msg.type==='ready'){mode(true);return;}
        if(msg.type==='remove'){remove(entry,msg.key);return;}
        if(msg.type!=='offer'||entry.offers.has(msg.key))return;
        const b=document.createElement('button');
        b.type='button';b.className='offered-tab';
        b.innerHTML='<svg><use href="#luGlobe"/></svg><span><b dir="auto"></b><small></small></span><svg><use href="#luArrowRight"/></svg>';
        b.querySelector('b').textContent=msg.title;b.querySelector('small').textContent=msg.site;
        b.onclick=()=>{if(!entry.take&&entry===active)select({entry,key:msg.key});};
        entry.offers.set(msg.key,b);cards.prepend(b);
        setTimeout(()=>remove(entry,msg.key),120000);
      });
      entry.heartbeat=setInterval(()=>{try{port.postMessage({type:'ping'});}catch{}},18000);
    }catch{mode(false);}
  }
  async function get({entry,key},sound,bounds){
    if(entry!==active||!entry.offers.has(key))throw Error('tab');
    remove(entry,key);
    const id=await new Promise(resolve=>{
      const timer=setTimeout(()=>finish(null),4000);
      function finish(id){
        clearTimeout(timer);entry.take=null;resolve(id);
        if(entry!==active)entry.port.disconnect();
      }
      entry.take={key,finish};
      try{entry.port.postMessage({type:'take',key});}catch{finish(null);}
    });
    if(!id)throw Error('tab');
    const mandatory={chromeMediaSource:'tab',chromeMediaSourceId:id};
    const stream=await navigator.mediaDevices.getUserMedia({
      audio:sound?{mandatory}:false,
      video:bounds?{mandatory:{...mandatory,maxFrameRate:bounds.frameRate.max,maxWidth:bounds.width.max,maxHeight:bounds.height.max}}:false
    });
    try{
      if(bounds)video.add(stream.getVideoTracks()[0]);
      const track=stream.getAudioTracks()[0];
      // TabCapture diverts playback. Monitor this one input locally without
      // sending the room mix back to the speakers.
      if(track){
        const ctx=new AudioContext({latencyHint:'interactive'});
        audio.set(track,ctx);
        ctx.createMediaStreamSource(new MediaStream([track])).connect(ctx.destination);
        track.addEventListener('ended',()=>end(track),{once:true});
        await ctx.resume();
      }
      return stream;
    }catch(error){for(const t of stream.getTracks()){end(t);t.stop();}throw error;}
  }
  function end(track){
    const ctx=audio.get(track);
    if(ctx){audio.delete(track);ctx.close().catch(()=>{});}
  }
  $('addonSetup').hidden=location.protocol==='file:';
  $('addonSetup').onclick=()=>$('tabGuide').showModal();
  return {show,hide,get,end,has:t=>video.has(t)};
})();
