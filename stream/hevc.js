// Windows desktop only. A bounded shared-memory channel keeps pixel
// data and encoded access units out of WebView2's JSON message queue.
(()=>{
'use strict';
const web=window.chrome?.webview;
if(!web||location.origin!=='http://127.0.0.1:57861'||!window.frameRoomHevc)return;
const slots=3;
const maxBytes=4194304;
const formats=new Map([['NV12',0],['I420',1],['BGRX',2],['BGRA',2],['RGBX',3],['RGBA',3]]);
class NativeHevc {
  constructor({output,error}){
    this.output=output;this.error=error;this.state='unconfigured';
    this.id=crypto.randomUUID().replaceAll('-','');
    this.free=[2,1,0];this.inflight=new Set();this.tail=Promise.resolve();
    this.buffer=null;this.opened=new Promise(resolve=>{this.resolve=resolve;});
    this.onBuffer=e=>{
      if(e.additionalData?.type!=='fr-hevc'||e.additionalData.id!==this.id)return;
      const buffer=e.getBuffer();
      if(this.buffer||this.state!=='configured'||e.additionalData.stride!==this.stride||
        buffer.byteLength!==2*slots*this.stride){
        web.releaseBuffer(buffer);this.fail();return;
      }
      this.buffer=buffer;this.resolve();
    };
    this.onMessage=e=>{
      if(typeof e.data!=='string'||e.data.length>150||this.state!=='configured')return;
      const [tag,op,id,raw,time,flag,len]=e.data.split(' ');
      if(tag!=='fr-hevc'||id!==this.id)return;
      const slot=Number(raw);
      if(op==='error'||!Number.isInteger(slot)||slot<0||slot>=slots)return this.fail();
      if(op==='free'){
        if(!this.inflight.delete(slot))return;
        this.free.push(slot);this.ondequeue?.();
      }else if(op==='chunk'){
        const size=Number(len),timestamp=Number(time);
        if(!this.buffer||!Number.isSafeInteger(timestamp)||timestamp<0||!Number.isInteger(size)||
            size<=0||size>maxBytes||!['0','1'].includes(flag))return this.fail();
        try{
          const bytes=new Uint8Array(this.buffer,this.stride*(slots+slot),size);
          // Source.output makes a private copy before returning. Never keep a
          // reference to a slot after acknowledging it to the native encoder.
          this.output({type:flag==='1'?'key':'delta',timestamp,byteLength:size,copyTo:target=>target.set(bytes)});
        }finally{if(this.state==='configured')this.post('ack',slot);}
      }
    };
  }
  post(op,...args){web.postMessage(['fr-hevc',op,this.id,...args].join(' '));}
  get encodeQueueSize(){return slots-this.free.length;}
  configure({width,height,bitrate,framerate}){
    if(this.state!=='unconfigured')throw Error('Already configured');
    this.width=width;this.height=height;this.stride=Math.max(width*height*4,maxBytes);
    web.addEventListener('sharedbufferreceived',this.onBuffer);
    web.addEventListener('message',this.onMessage);
    this.state='configured';
    this.post('open',width,height,framerate,Math.round(bitrate/1000));
  }
  // WGC usually supplies native-size NV12. During a live change the input
  // can still be larger than the encoder, including a cached still picture.
  // Draw only mismatches and keep a single surface per encoder.
  fit(frame){
    const {width,height}=this;
    if(frame.visibleRect?.width===width&&frame.visibleRect?.height===height)return frame;
    this.scaler??=new OffscreenCanvas(width,height).getContext('2d',{alpha:false});
    this.scaler.drawImage(frame,0,0,width,height);
    return new VideoFrame(this.scaler.canvas,{timestamp:frame.timestamp,alpha:'discard'});
  }
  encode(frame,{keyFrame}){
    if(this.state!=='configured'||!this.free.length)throw Error('HEVC busy');
    const slot=this.free.pop(),input=frame.clone(),timestamp=input.timestamp;
    this.inflight.add(slot);
    this.tail=this.tail.then(async()=>{
      let copy;
      try{
        await this.opened;
        if(this.state!=='configured')return;
        const width=this.width,height=this.height;
        copy=this.fit(input);
        const fmt=formats.get(copy.format);
        const format=fmt??3,opts=fmt===undefined?{format:'RGBA'}:{};
        const size=copy.allocationSize(opts);
        if(size!==(format<2?width*height*1.5:width*height*4))throw Error('HEVC layout');
        const dst=new Uint8Array(this.buffer,this.stride*slot,size);
        const layout=await copy.copyTo(dst,opts);
        if(this.state!=='configured')return;
        if(layout[0].offset!==0||layout[0].stride!==(format<2?width:width*4)||
           (format<2&&(layout[1].offset!==width*height||layout[1].stride!==(format?width/2:width)))||
           (format===1&&(layout[2].offset!==width*height*1.25||layout[2].stride!==width/2)))
          throw Error('HEVC plane layout');
        this.post('push',slot,timestamp,keyFrame?1:0,format);
      }finally{if(copy!==input)copy?.close();input.close();}
    }).catch(()=>this.fail());
  }
  fail(){
    if(this.state==='closed')return;
    this.close();this.error(Error('Windows HEVC encoder unavailable'));
  }
  close(){
    if(this.state==='closed')return;
    this.state='closed';this.resolve();this.scaler=null;
    web.removeEventListener('message',this.onMessage);
    web.removeEventListener('sharedbufferreceived',this.onBuffer);
    try{this.post('close');}catch{}
    const buf=this.buffer;
    if(buf)this.tail.finally(()=>{try{web.releaseBuffer(buf);}catch{}});
  }
}
window.FrameHevc=NativeHevc;
})();
