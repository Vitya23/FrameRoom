'use strict';
// Synthetic, disposable portraits. The centre marker, image dimensions and
// original frame durations are known without using a real profile or files.
const assert=require('node:assert/strict'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
async function run(){
 const {browser,server,participant,errors}=await openClients();
 try{
  const pc=await participant('Аватар',{hybrid:true,friends:true});
  pc.setDefaultTimeout(10000);await pc.addInitScript(guest,false);await pc.reload();
  const q=s=>pc.locator('#frameLumo '+s).first();
  const control=k=>q('#dialog [data-id="A01.'+k+'"]');
  const owner=()=>q('#app [data-do=profile][data-val="0"]:visible').click();
  await q('[data-do=setup]').click();await pc.fill('#nickname','Рамки');await q('[data-do=saveIdentity]').click();
  await q('.my-face .online').waitFor();await owner();await q('#dialog [data-do=avatarStudio]').click();
  const png=await pc.evaluate(()=>{
   const c=document.createElement('canvas');c.width=c.height=300;
   const g=c.getContext('2d');g.fillStyle='#69cc8f';g.fillRect(0,0,300,300);
   g.fillStyle='#ff1000';g.beginPath();g.arc(150,150,28,0,Math.PI*2);g.fill();
   return c.toDataURL().split(',')[1];
  });
  await control('editorPhoto').click();
  await q('#file-photo').setInputFiles({name:'marker.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await q('#avatarStatus3').waitFor({state:'hidden'});await control('apply').click();
  await control('hat.knit').click();await control('trim.snow').click();await control('rim.silver').click();
  await control('commit').click();await q('#dialog[open]').waitFor({state:'hidden'});
  const center=await pc.evaluate(async()=>{
   const img=new Image();img.src='data:image/webp;base64,'+book().avatar;await img.decode();
   const c=document.createElement('canvas');c.width=c.height=128;const g=c.getContext('2d');g.drawImage(img,0,0);
   const data=g.getImageData(0,0,128,128).data;let x=0,y=0,n=0;
   for(let i=0;i<data.length;i+=4)if(data[i]>170&&data[i+1]<90&&data[i+2]<90){
    n++;x+=(i/4)%128+.5;y+=Math.floor(i/512)+.5;
   }
   return [x/n,y/n,n];
  });
  if(process.env.FR_UI_SHOTS){
   const page=await browser.newPage({viewport:{width:220,height:180}});
   await page.setContent('<body style="background:#292037;display:grid;place-items:center;margin:0"><img style="width:128px;height:128px;border-radius:50%;border:2px solid #c1fe4d">');
   await page.locator('img').evaluate((el,s)=>{el.src='data:image/webp;base64,'+s;return el.decode();},await pc.evaluate(()=>book().avatar));
   await page.screenshot({path:path.join(process.env.FR_UI_SHOTS,'avatar-center.png')});await page.close();
  }
  console.log('Marker x/y, count',center);
  assert(center[2]>70&&center.slice(0,2).every(v=>Math.abs(v-64)<1.1));
  const results=await pc.evaluate(()=>{
   const {validArt,motionFrames}=createFrameProfiles(),card=motion=>({motion,ms:2560,banner:'',effect:'none'});
   const strip=(n,side)=>{
    const canvas=document.createElement('canvas');canvas.width=n*side;canvas.height=side;
    const g=canvas.getContext('2d',{alpha:false});
    for(let i=0;i<n;i++){g.fillStyle='hsl('+i*360/n+',70%,55%)';g.fillRect(i*side,0,side,side);}
    const data=atob(canvas.toDataURL('image/webp',.75).split(',')[1]);
    const payload=data.slice(data.indexOf('VP8 '));
    const b=new Uint8Array(12+payload.length);
    b.set(new TextEncoder().encode('RIFF0000WEBP'));new DataView(b.buffer).setUint32(4,b.length-8,true);
    for(let i=0;i<payload.length;i++)b[12+i]=payload.charCodeAt(i);
    return btoa(String.fromCharCode(...b));
   };
   const old=strip(8,96);book().profileArt=card(old);
   const formats=[[8,96],[16,64],[32,48],[64,32]].map(([n,side])=>{
    const asset=strip(n,side);
    return validArt(card(asset))&&motionFrames(asset)===n&&motionFrames(asset,{naturalWidth:n*side,naturalHeight:side})===n&&
     !motionFrames(asset,{naturalWidth:n*side+1,naturalHeight:side});
   });
   const rejected=[card(strip(9,96)),card(strip(32,50)),card(strip(64,48)),card(old+'AAAA'),card('A'.repeat(23556)),
    card('data:image/webp;base64,'+old),{...card(old),ms:4801},{...card(old),ms:0},{...card(old),file:1}];
   return {formats,invalid:rejected.filter(validArt).length};
  });
  assert.deepEqual(results,{formats:[true,true,true,true],invalid:0});
  await owner();
  const legacy=q('#dialog .loop30[data-frames="8"]');
  await legacy.locator('img.blend30').waitFor({state:'attached'});
  assert.equal(await legacy.locator('img').count(),2);
  assert.match(await legacy.locator('img.blend30').evaluate(el=>getComputedStyle(el).animationName),/friendBlend/);
  await pc.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await legacy.locator('img.blend30').evaluate(el=>getComputedStyle(el).animationName),'none');
  assert.deepEqual(errors,[]);
  console.log('PASS framed portrait centred, legacy playback, four allowed layouts and size guards, reduced motion');
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
