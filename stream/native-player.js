// Only Receiver -> Reader (signature checked) -> Sink can feed the desktop
// player. No second decoder, raw image mapping, extra connection or URL.
(()=>{
'use strict';
const web=window.chrome?.webview;
if(!window.frameRoomD3D||!web?.releaseBuffer||location.origin!=='http://127.0.0.1:57861')return;
const large=4194304,small=262144,slots=8;
class NativePlayer {
  constructor(sink,events){
    this.sink=sink;this.events=events;this.enabled=true;this.active=null;
    this.buffer=e=>this.receive(e);this.message=e=>this.update(e.data);
    web.addEventListener('sharedbufferreceived',this.buffer);
    web.addEventListener('message',this.message);
    sink.nativeOutput=this;
  }
  send(op){web.postMessage('fr-d3d '+this.active.id+' '+op);}
  dispose(){
    this.sink.nativeOutput=null;
    web.removeEventListener('sharedbufferreceived',this.buffer);
    web.removeEventListener('message',this.message);
    this.clear();
  }
  clear(){
    const s=this.active;if(!s)return;
    clearInterval(s.timer);
    try{this.send('close');}catch{}
    this.active=null;
    if(s.buffer)try{web.releaseBuffer(s.buffer);}catch{}
    s.pending.length=0;
    this.events.changed(null);
  }
  fail(reason){
    this.enabled=false;this.clear();
    this.events.failed(reason);
  }
  place(rect){
    const s=this.active;if(!s)return;
    const next=rect?'place '+rect.join(' '):'hide';
    if(next!==s.rect){this.send(next);s.rect=next;}
  }
  receive(e){
    if(e.additionalData?.type!=='fr-d3d')return;
    const s=this.active;
    try{
      const b=e.getBuffer();
      if(!s||s.id!==e.additionalData.id||s.buffer||b.byteLength!==large+(slots-1)*small){
        web.releaseBuffer(b);
        if(s&&s.id===e.additionalData.id)this.fail('mapping');
        return;
      }
      s.buffer=b;this.flush(s);
    }catch{if(s&&this.active===s&&s.id===e.additionalData.id)this.fail('mapping');}
  }
  update(text){
    if(text==='fr-d3d minimized'||text==='fr-d3d restored'){
      this.minimized=text==='fr-d3d minimized';
      if(this.minimized&&this.active){
        this.sleeping=true;this.clear();
      }else if(!this.minimized&&this.sleeping){
        this.sleeping=false;this.events.resume?.();
      }
      return;
    }
    const s=this.active;
    if(!s||typeof text!=='string'||text.length>160||!text.startsWith('fr-d3d '+s.id+' '))return;
    const [,,op,a,b,c,d,e]=text.split(' ');
    if(op==='error'){this.fail(a||'device');return;}
    if(op==='motion'||op==='fullscreen'){this.events[op]?.();return;}
    if(op==='free'){
      const slot=Number(a);
      if(!s.used.delete(slot))return;
      // Sample real presentation counters at input cadence. The lower-rate
      // status updates alone would alias with the one-second FPS meter.
      const decoded=Number(b),shown=Number(c),skipped=Number(d);
      if(s.started&&[decoded,shown,skipped].every(Number.isSafeInteger)&&decoded>=s.decoded&&shown>=s.shown){
        this.sink.decoded+=decoded-s.decoded;
        if(shown>s.shown)s.progress=performance.now();
        s.decoded=decoded;s.shown=shown;s.skipped=skipped;
      }
      try{this.flush(s);}catch{this.fail('write');}
    }else if(op==='present'){
      const [decoded,shown,skipped,delay,gap]=[a,b,c,d,e].map(Number);
      if(![decoded,shown,skipped,delay,gap].every(Number.isSafeInteger)||decoded<s.decoded||shown<s.shown||delay<0||delay>100)return;
      this.sink.decoded+=decoded-s.decoded;
      if(shown!==s.shown)s.progress=performance.now();
      s.decoded=decoded;s.shown=shown;s.skipped=skipped;s.delay=delay;
      s.maxGap=Math.max(s.maxGap,gap);
      this.events.changed(s);
    }
  }
  flush(s){
    while(s.buffer&&s.pending.length){
      const {data,ts,key}=s.pending[0];
      let slot=0;
      if(data.length<=small){
        for(let i=1;i<slots;i++)if(!s.used.has(i)){slot=i;break;}
      }
      if(s.used.has(slot))return;
      const offset=slot?large+(slot-1)*small:0;
      new Uint8Array(s.buffer,offset,data.length).set(data);
      s.used.add(slot);s.pending.shift();s.bytes-=data.length;
      this.send('push '+slot+' '+data.length+' '+ts+' '+Number(key));
    }
  }
  // null hands a supported browser codec back to the existing Sink. false
  // means the next prediction depends on a missing picture, request an IDR.
  offer(data,meta){
    const {codec,width,height,key,ts}=meta;
    const family=FrameRelayCodec.family(codec);
    if(!this.enabled||!['h264','hevc'].includes(family)){
      this.clear();return null;
    }
    // Stay on the authenticated stream and keep audio and forwarding alive.
    // Drop local video work while the window is minimized or in the tray.
    if(this.minimized){this.sleeping=true;return true;}
    let s=this.active;
    if(s&&(s.codec!==codec||s.width!==width||s.height!==height||ts<=s.last)){
      this.clear();s=null;
    }
    if(!s&&!key)return false;
    try{
      if(!s){
        if(this.sink.decoder)this.sink.clear();
        s=this.active={id:crypto.randomUUID().replaceAll('-',''),codec,width,height,used:new Set(),
          pending:[],bytes:0,decoded:0,shown:0,skipped:0,delay:0,maxGap:0,progress:performance.now()};
        this.sink.codec=codec;
        this.send('open '+(family==='hevc'?2:1)+' '+width+' '+height);
        this.events.changed(s);
        s.timer=setInterval(()=>{
          if(this.active===s&&s.input-s.progress>2000)this.fail('stall');
          else if(this.active===s&&!s.shown&&performance.now()-s.progress>2800)this.fail('startup');
        },400);
      }
      // A large startup IDR may release several hundred ms of compressed
      // deltas while the device is opening. Keep the byte limit in both states.
      if(s.shown&&!s.pending.length)s.warm=true;
      if(s.pending.length>=(s.warm?12:48)||s.bytes+data.length>2*large){this.fail('congestion');return null;}
      const now=performance.now();
      if(s.shown&&now-s.input>1000)s.progress=now;
      s.input=now;s.last=ts;s.bytes+=data.length;
      s.pending.push({data,key,ts});this.flush(s);return true;
    }catch{this.fail('bridge');return null;}
  }
}
window.FrameNativePlayer=NativePlayer;
})();
