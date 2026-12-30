'use strict';
// Reproducible resolution target. A small textured object moves in front of a
// static background. Only the same public still and VP8 frame strip are given
// to the application algorithm. Originals are retained by the scorer only.
const {chromium}=require(process.env.FR_PW||'playwright-core');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const file=path.join(__dirname,'../app/stream/avatar-detail.js');
const source=fs.readFileSync(file,'utf8');
async function measure({side,count,preview}){
 const image=src=>new Promise((ok,fail)=>{const img=new Image();img.onload=()=>ok(img);img.onerror=fail;img.src=src;});
 const avatarUrl=s=>'data:image/webp;base64,'+s;
 const gfx=(w=128,h=128)=>{
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const g=canvas.getContext('2d',{alpha:false,willReadFrequently:true});g.imageSmoothingQuality='high';return g;
 };
 const strip=gfx(count*side,side),frames=[];
 for(let f=0;f<count;f++){
  const g=gfx(),t=f*Math.PI*2/count;
  const x=Math.round(12*Math.sin(t)),y=Math.round(7*Math.sin(2*t));
  g.fillStyle='#273556';g.fillRect(0,0,128,128);g.translate(x,y);
  g.fillStyle='#0c1830';g.beginPath();g.arc(64,64,43,0,Math.PI*2);g.fill();
  g.strokeStyle='#36c39f';g.lineWidth=4;g.stroke();
  g.strokeStyle='#ffce70';g.lineWidth=2;
  for(let i=0;i<27;i++){
   const phi=i*Math.PI*2/27;
   g.beginPath();g.moveTo(64+27*Math.cos(phi),64+27*Math.sin(phi));g.lineTo(64+37*Math.cos(phi),64+37*Math.sin(phi));g.stroke();
  }
  g.fillStyle='#f8f7e1';g.font='bold 29px sans-serif';g.textAlign='center';g.fillText('FR',64,74);
  g.fillStyle='#ff8484';g.fillRect(59,80,10,3);
  // A separate region intentionally has no equivalent in the still.
  g.fillStyle=f>count/3&&f<count*2/3?'#c36b89':'#44668a';g.fillRect(10,9,14,13);
  frames.push({x,y,ctx:g});
  strip.drawImage(g.canvas,f*side,0,side,side);
 }
 const encode=(g,cap)=>{
  for(const quality of [.86,.72,.55,.36,.2,.09,.03,0]){
   const url=g.canvas.toDataURL('image/webp',quality);
   if(url.length<=cap+23)return url.slice(23);
  }
  throw Error('fixture exceeded byte budget');
 };
 const guide=encode(frames[0].ctx,8192),data=encode(strip,23552);
 const img=await image(avatarUrl(data));
 const still=await image(avatarUrl(guide)),start=performance.now();
 const out=await window.FramePortraitDetail(img,count,side,still);
 const cost=Math.round(performance.now()-start);
 if(!out||out.height!==128||out.width!==128*count)throw Error('invalid dimensions');
 const raw=gfx(),detail=gfx(),low=gfx(side,side);
 let base=0,after=0,changed=0,worse=0,colourChanges=0;
 const unique=new Set();
 for(let f=0;f<count;f++){
  const {x,y,ctx}=frames[f];
  low.drawImage(img,f*side,0,side,side,0,0,side,side);raw.drawImage(low.canvas,0,0,128,128);
  detail.drawImage(out,out.height*f,0,out.height,out.height,0,0,128,128);
  const pixels=g=>g.getImageData(0,0,128,128).data;
  const a=pixels(raw),b=pixels(detail),ref=pixels(ctx);
  unique.add(detail.canvas.toDataURL());
  // A new colour must survive, even when the guide has no such colour.
  if(f>count/3&&f<count*2/3){
   const index=4*((15+y)*128+17+x);
   if(b[index]>140)colourChanges++;
  }
  if(preview&&f===Math.floor(count/7)){
   const sample=gfx(3*192,192);
   [raw,detail,ctx].forEach((obj,i)=>sample.drawImage(obj.canvas,i*192,0,192,192));
   sample.canvas.id='target'+side;document.body.append(sample.canvas);
  }
  if(!x&&!y)continue;
  let e0=0,e1=0;
  for(let i=0;i<a.length;i+=4){
   const px=i/4%128,py=Math.floor(i/512);
   if((px-64-x)**2+(py-64-y)**2>45*45)continue;
   for(let k=i;k<i+3;k++){
    e0+=(a[k]-ref[k])**2;e1+=(b[k]-ref[k])**2;
   }
  }
  base+=e0;after+=e1;changed++;worse+=e1>e0;
 }
 return {side,count,worker:out instanceof ImageBitmap,base64Chars:data.length,colourChanges,distinct:unique.size,changed,worse,improvement:Math.round(100*(1-after/base)),ms:cost};
}
(async()=>{
 const browser=await chromium.launch({...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
  headless:true,args:['--disable-background-networking','--mute-audio','--host-resolver-rules=MAP * ~NOTFOUND']});
 try{
  const p=await browser.newPage();
  const root='http://127.0.0.1:19172/';
  await p.route('**/*',r=>{
   switch(r.request().url()){
    case root:return r.fulfill({contentType:'text/html',body:'<body><script src="avatar-detail.js"></script></body>'});
    case root+'avatar-detail.js':return r.fulfill({contentType:'text/javascript',body:source});
    default:return r.abort();
   }
  });
  await p.goto(root);
  for(const [side,count,worker] of [[48,32,true],[32,64,true],[64,16,true],[48,32,false]]){
   if(!worker)await p.evaluate(()=>{window.Worker=undefined;});
   const result=await p.evaluate(measure,{side,count,preview:worker&&!!process.env.FR_LUMO_OUT});
   console.log('Moving target',JSON.stringify(result));
   if(worker&&process.env.FR_LUMO_OUT)await p.locator('#target'+side).screenshot({path:path.join(process.env.FR_LUMO_OUT,'detail-'+side+'.png')});
   assert.equal(result.worker,worker);
   assert.equal(result.colourChanges,Math.ceil(2*count/3)-Math.floor(count/3)-1);
   assert(result.distinct>=count*.8);
   assert(result.improvement>10&&result.worse<result.changed/4);
  }
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
