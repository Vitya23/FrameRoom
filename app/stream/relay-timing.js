// Compare the same verified pictures on two independent clocks. Sender PTS
// describes media cadence, not GPU completion time. Only differences between
// intervals are meaningful here, never absolute one-way network latency.
(()=>{
'use strict';
window.FrameRelayTiming=class FrameRelayTiming {
  constructor(){this.reset();}
  reset(){
    this.first=this.last=null;
    this.intervals=0;this.fresh=false;
    this.maxSourceMs=this.maxArrivalMs=null;
  }
  frame(seq,ts,assembledAt,codec,width,height){
    if(!Number.isInteger(seq)||seq<1||seq>0xffffffff||!Number.isSafeInteger(ts)||ts<0||
       !Number.isFinite(assembledAt)||assembledAt<0||typeof codec!=='string'||!codec||
       !Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||
       width%2||height%2||Math.max(width,height)>2560||Math.min(width,height)>1440){
      this.reset();return;
    }
    const prev=this.last,point={seq,ts,at:assembledAt,codec,width,height};
    // A replacement source can restart its clock even at the same size.
    // Source.encode also clamps regressing timestamps to the prior PTS + 1.
    if(!this.first||seq<=prev.seq||ts-prev.ts<=1||ts-prev.ts>2000000||
       assembledAt<prev.at||assembledAt-prev.at>2000||prev.codec!==codec||
       prev.width!==width||prev.height!==height){
      this.first=point;this.intervals=0;this.maxSourceMs=this.maxArrivalMs=null;
    }else{
      this.intervals++;
      // A missing picture is not a long capture interval.
      if(seq===prev.seq+1)this.maxSourceMs=Math.max(this.maxSourceMs,(ts-prev.ts)/1000);
      this.maxArrivalMs=Math.max(this.maxArrivalMs,assembledAt-prev.at);
    }
    this.last=point;this.fresh=true;
  }
  sample(now){
    const result={sourceFps:null,arrivalFps:null,driftMs:null,ageMs:null,skipped:null};
    const a=this.first,b=this.last,n=this.intervals;
    if(!b)return result;
    if(!Number.isFinite(now)||now<b.at){this.reset();return result;}
    result.ageMs=now-b.at;
    // One shared boundary frame for adjacent samples. After a silent sample
    // retain only the age reference, so recovery starts a new measurement.
    this.first=this.fresh&&result.ageMs<2000?b:null;
    this.intervals=0;this.fresh=false;
    const {maxSourceMs,maxArrivalMs}=this;
    this.maxSourceMs=this.maxArrivalMs=null;
    if(!n||result.ageMs>=2000)return result;
    result.maxSourceMs=maxSourceMs;result.maxArrivalMs=maxArrivalMs;
    result.skipped=b.seq-a.seq-n;
    const mediaMs=(b.ts-a.ts)/1000,arrivalMs=b.at-a.at;
    if(n<3||arrivalMs>2500)return result;
    if(arrivalMs>=100)result.arrivalFps=n*1000/arrivalMs;
    // A recovery key can skip an arbitrary number of unseen pictures.
    // A coalesced burst can have zero arrival span but a valid media span.
    if(!result.skipped&&mediaMs>=100&&mediaMs<=2500&&n*1000<=120*mediaMs){
      result.sourceFps=n*1000/mediaMs;
      result.driftMs=arrivalMs-mediaMs;
    }
    return result;
  }
};
})();
