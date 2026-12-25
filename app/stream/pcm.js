// 48 kHz stereo PCM16. Keep a short queue for scheduler jitter and drop stale
// packets instead of accumulating latency when a window was in the background.
class FrameRoomInput extends AudioWorkletProcessor {
  constructor(){
    super();
    this.queue=new Float32Array(16384);
    this.head=0;this.tail=0;this.primed=false;this.alive=true;
    this.port.onmessage=e=>{
      if(e.data==='close'){this.alive=false;this.head=this.tail;return;}
      if(e.data==='clear'){this.head=this.tail;this.primed=false;return;}
      const data=e.data;
      if(!(data instanceof Int16Array)||!this.alive)return;
      for(let i=0;i<data.length;i++)this.queue[this.tail++ & 16383]=data[i]/32768;
      if(this.tail-this.head>7680)this.head=this.tail-2880;
    };
  }
  process(inputs,outputs){
    if(!this.alive)return false;
    const [left,right]=outputs[0];
    if(!this.primed){
      if(this.tail-this.head<1920)return true;
      this.primed=true;
    }
    const n=Math.min(left.length,(this.tail-this.head)/2);
    for(let i=0;i<n;i++){
      left[i]=this.queue[this.head++ & 16383];
      right[i]=this.queue[this.head++ & 16383];
    }
    if(n<left.length)this.primed=false;
    return true;
  }
}
registerProcessor('frameroom-input',FrameRoomInput);
