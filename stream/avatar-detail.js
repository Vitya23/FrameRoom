// The same renderer runs in a local worker or in small slices on older WebViews.
(()=>{
'use strict';
const background=typeof document==='undefined';
// The two images are public, bounded derivatives of the same portrait. Work
// on the 128 px grid so even a fractional step in a 32 px cell can be aligned.
function portraitLuma(data){
 const luma=new Uint8Array(data.length/4);
 for(let i=0,j=0;i<data.length;i+=4,j++)luma[j]=(data[i]+2*data[i+1]+data[i+2])>>2;
 return luma;
}
function portraitMotion(target,reference){
 // Match a 5 x 5 stencil around each block. Search in three-pixel steps,
 // then refine to one pixel. Large movements without a match stay untouched.
 const offsets=new Int16Array(256),quality=new Float32Array(256);
 const votes=new Uint16Array(37*37);
 let winner=0,bestVotes=0;
 const error=(i,d,stop)=>{
  let sum=0;
  for(let row=i-6*128;row<=i+6*128;row+=3*128){
   for(let k=row-6;k<=row+6;k+=3){
    const delta=target[k]-reference[k+d];
    sum+=delta*delta;
   }
   if(sum>=stop)break;
  }
  return sum;
 };
 for(let y=12;y<120;y+=8)for(let x=12;x<120;x+=8){
  const cell=(y>>3)*16+(x>>3),i=128*y+x;
  const zero=error(i,0,Infinity);
  if(zero<25*5*5)continue;
  let dx=0,dy=0,best=zero;
  const search=(cx,cy,r,step)=>{
   for(let v=cy-r;v<=cy+r;v+=step){
    if(y+v<8||y+v>=120)continue;
    for(let u=cx-r;u<=cx+r;u+=step){
     if(x+u<8||x+u>=120)continue;
     const e=error(i,v*128+u,best)+u*u+v*v;
     if(e<best){best=e;dx=u;dy=v;}
    }
   }
  };
  search(0,0,15,3);search(dx,dy,2,1);
  if(best>=25*17*17||best>zero*.64)continue;
  const d=dy*128+dx;
  offsets[cell]=d;
  const n=++votes[(dy+18)*37+dx+18];
  if(n>bestVotes){bestVotes=n;winner=d;}
 }
 // Prefer coherent motion to scattered matches in similarly coloured areas.
 // Reject ambiguous detail instead of leaving a ghost at the old position.
 const sy=Math.round(winner/128),sx=winner-sy*128;
 const initial=offsets.slice();
 for(let y=12;y<120;y+=8)for(let x=12;x<120;x+=8){
  const cell=(y>>3)*16+(x>>3),i=y*128+x;
  let d=offsets[cell],cost=error(i,d,Infinity);
  const dominant=bestVotes>=6&&x+sx>=8&&x+sx<120&&y+sy>=8&&y+sy<120;
  if(dominant){
   const candidate=error(i,winner,cost*2.5+3600);
   if(candidate<cost*2.5+3600){d=winner;cost=candidate;}
  }
  let support=0;
  for(let j=cell-16;j<=cell+16;j+=16)for(let k=j-1;k<=j+1;k++)if(initial[k]===d)support++;
  offsets[cell]=d;
  const reliable=dominant&&d===winner;
  const residual=Math.sqrt(cost/25),limit=reliable?34:24;
  const agreement=d===0||reliable?1:Math.min(1,Math.max(0,(support-1)*.5));
  quality[cell]=agreement*Math.min(1,Math.max(0,(limit-residual)/(reliable?16:14)));
 }
 return {offsets,quality};
}
// Overlap the estimates with triangular weights. Each matching patch
// contributes its own aligned details, never pixels from adjacent frames.
function portraitRestore(pix,guide,blur,reference,r,delta){
 const side=128;
 delta.fill(0);
 if(reference){
  const {offsets,quality}=portraitMotion(portraitLuma(pix),reference);
  for(let cy=12;cy<120;cy+=8)for(let cx=12;cx<120;cx+=8){
   const cell=(cy>>3)*16+(cx>>3),alpha=quality[cell];
   if(!alpha)continue;
   const d=offsets[cell]*4;
   for(let y=cy-7;y<cy+8;y++){
    const weight=alpha*(8-Math.abs(y-cy))/64;
    for(let x=cx-7;x<cx+8;x++){
     const i=(128*y+x)*4,j=i+d;
     const diff=Math.max(Math.abs(blur[j]-pix[i]),Math.abs(blur[j+1]-pix[i+1]),Math.abs(blur[j+2]-pix[i+2]));
     if(diff>=72)continue;
     const a=weight*(8-Math.abs(x-cx))*Math.min(1,(72-diff)/42);
     // Recover high frequencies, keeping actual frame colour and lighting.
     for(let k=0;k<3;k++)delta[i+k]+=a*(guide[j+k]-blur[j+k]+.4*(blur[j+k]-pix[i+k]));
     delta[i+3]+=a;
    }
   }
  }
 }
 // Residual sharpening is limited to edges in this actual frame.
 const step=r*4,line=side*step;
 for(let y=r;y<side-r;y++)for(let x=r;x<side-r;x++){
  const i=4*(y*side+x);
  const weight=1-delta[i+3];
  for(let k=i;k<i+3;k++){
   const high=pix[k]-(pix[k-step]+pix[k+step]+pix[k-line]+pix[k+line])*.25;
   delta[k]+=Math.max(-17,Math.min(17,.52*high))*weight;
  }
 }
 for(let i=0;i<pix.length;i+=4)for(let k=i;k<i+3;k++)pix[k]+=delta[k];
}
async function render(img,count,side,still,signal){
 if(![[16,64],[32,48],[64,32]].some(([n,h])=>n===count&&h===side)||
    (img.naturalWidth||img.width)!==count*side||(img.naturalHeight||img.height)!==side)return null;
 const size=128;
 const make=(w,h)=>{
  const c=background?new OffscreenCanvas(w,h):document.createElement('canvas');
  if(!background){c.width=w;c.height=h;}
  const g=c.getContext('2d',{alpha:false,willReadFrequently:true});
  g.imageSmoothingQuality='high';return g;
 };
 const out=make(size*count,size),work=make(size,size),low=make(side,side);
 let guide,blur;
 if(still&&(still.naturalWidth||still.width)===128&&(still.naturalHeight||still.height)===128){
   work.drawImage(still,0,0,size,size);guide=work.getImageData(0,0,size,size).data;
   low.drawImage(still,0,0,side,side);work.drawImage(low.canvas,0,0,size,size);
   blur=work.getImageData(0,0,size,size).data;
 }
 const reference=blur&&portraitLuma(blur);
 const r=Math.round(size/side),delta=new Float32Array(size*size*4);
 let turn=performance.now();
 for(let f=0;f<count;f++){
  if(!background&&performance.now()-turn>=4){
   await new Promise(resolve=>setTimeout(resolve,0));
   turn=performance.now();
  }
  if(signal?.aborted)return null;
  // Crop first to avoid filtering across neighbouring cells.
  low.drawImage(img,f*side,0,side,side,0,0,side,side);
  work.drawImage(low.canvas,0,0,size,size);
  const frame=work.getImageData(0,0,size,size);
  portraitRestore(frame.data,guide,blur,reference,r,delta);
  out.putImageData(frame,f*size,0);
 }
 return out.canvas;
}

if(background){
 self.onmessage=async({data:{img,count,side,still}})=>{
  try{
   const sheet=await render(img,count,side,still);
   const result=sheet.transferToImageBitmap();
   self.postMessage(result,[result]);
  }catch{self.postMessage(null);}
  finally{img.close();still?.close();}
 };
 return;
}
const path=document.currentScript?.src;
async function offload(img,count,side,still,signal){
 let worker,frames,guide,timer,cancel;
 try{
  worker=new Worker(path);
  const pending=new Promise(resolve=>{
   cancel=()=>resolve(null);
   signal?.addEventListener('abort',cancel,{once:true});
   timer=setTimeout(cancel,8000);
   worker.onerror=cancel;
   worker.onmessageerror=cancel;
   worker.onmessage=e=>resolve(e.data);
  });
  frames=await createImageBitmap(img);
  if(still)guide=await createImageBitmap(still);
  if(signal?.aborted)return null;
  worker.postMessage({img:frames,count,side,still:guide},guide?[frames,guide]:[frames]);
  return await pending;
 }catch{return null;}
 finally{
  worker?.terminate();
  if(cancel)signal?.removeEventListener('abort',cancel);
  clearTimeout(timer);
  frames?.close();guide?.close();
 }
}
window.FramePortraitDetail=async(img,count,side,still,signal)=>{
 if(signal?.aborted)return null;
 if(path&&window.Worker&&window.OffscreenCanvas&&window.createImageBitmap){
  const result=await offload(img,count,side,still,signal);
  if(result||signal?.aborted)return result;
 }
 return render(img,count,side,still,signal);
};
})();
