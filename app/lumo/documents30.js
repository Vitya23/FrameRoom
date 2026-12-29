// Documents are read only after an explicit preview request. Never place
// untrusted bytes in the WebView's URL, an iframe, a plugin or an HTML layer.
let pdfSession30=null;
function endPDF30(){
 const job=pdfSession30;if(!job)return;
 pdfSession30=null;clearTimeout(job.timer);
 job.paint?.cancel();
 job.canvas.width=job.canvas.height=0;
 job.port?.terminate();
 job.worker?.destroy();
 if(job.task)job.task.destroy().catch(()=>{});
 job.box.replaceChildren();
}
listen(dialog,'close',()=>{if(!dialog.open)endPDF30()});
signal.addEventListener('abort',endPDF30,{once:true});
async function previewPDF30(room,index,message){
 endPDF30();
 const box=$('.pdfFrame30',dialog);
 if(!box)return;
 const canvas=document.createElement('canvas'),job={box,canvas};
 pdfSession30=job;
 const status=$('.pdfStatus30',dialog),prev=$('[data-page="-1"]',box),next=$('[data-page="1"]',box);
 const active=()=>job===pdfSession30&&dialog.open&&S.dialog==='filePreview30'&&box.isConnected&&
  here()===room&&room.messages[index]===message&&!signal.aborted;
 function fail(text){
  if(job!==pdfSession30)return;
  const show=active();endPDF30();
  if(show){box.hidden=true;status.textContent=text||'Не удалось показать документ. Вы можете сохранить файл.';}
 }
 function deadline(){clearTimeout(job.timer);job.timer=setTimeout(()=>fail('Документ слишком долго открывается. Сохраните файл для просмотра.'),15000);}
 try{
  const blob=await chatStore.file(message);
  if(!active())return;
  if(!blob?.size||blob.size>8*1024*1024||!(await blob.slice(0,1024).text()).includes('%PDF-'))return fail();
  const [lib,bytes]=await Promise.all([import(new URL('stream/fr-document.js',document.baseURI).href),blob.arrayBuffer()]);
  if(!active())return;
  deadline();
  // A dedicated local worker is required. No fake-worker fallback that
  // parses a document on the user interface thread.
  job.port=new Worker(new URL('stream/fr-document-worker.js',document.baseURI),{type:'module'});
  job.port.onerror=()=>fail();
  job.worker=new lib.PDFWorker({port:job.port,verbosity:0});
  const task=job.task=lib.getDocument({data:new Uint8Array(bytes),worker:job.worker,
   isEvalSupported:false,disableFontFace:true,useSystemFonts:true,useWorkerFetch:false,
   disableAutoFetch:true,disableStream:true,disableRange:true,enableXfa:false,
   maxImageSize:16777216,canvasMaxAreaInBytes:16777216,useWasm:false,
   isImageDecoderSupported:false,verbosity:0});
  task.onPassword=()=>fail('Документ защищён паролем. Сохраните его и откройте в программе для PDF.');
  const doc=await task.promise;
  if(!active())return;
  const count=doc.numPages;
  if(!Number.isSafeInteger(count)||count<1)return fail();
  canvas.setAttribute('role','img');
  box.prepend(canvas);box.hidden=false;
  let shown=0,painting=false;
  async function page(number){
   if(!active()||painting||number<1||number>count)return;
   deadline();painting=true;prev.disabled=next.disabled=true;
   try{
    const pg=await doc.getPage(number);
    if(!active())return;
    const original=pg.getViewport({scale:1});
    const max=Math.max(original.width,original.height);
    if(!Number.isFinite(max)||max<=0)return fail();
    const viewport=pg.getViewport({scale:Math.min(2048/max,1440/original.width)});
    if(!Number.isFinite(viewport.width)||!Number.isFinite(viewport.height)||viewport.width<1||viewport.height<1)return fail();
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    canvas.setAttribute('aria-label','Страница '+number+' из '+count);
    job.paint=pg.render({canvas,viewport,annotationMode:lib.AnnotationMode.DISABLE,background:'#fff'});
    await job.paint.promise;
    if(!active())return;
    job.paint=null;pg.cleanup();clearTimeout(job.timer);
    shown=number;
    status.textContent=shown+' из '+count+' · '+chatStore.channelFiles.size(blob.size);
    prev.disabled=shown===1;next.disabled=shown===count;
    prev.hidden=next.hidden=count===1;
    painting=false;
   }catch{fail()}
  }
  prev.onclick=()=>page(shown-1);next.onclick=()=>page(shown+1);
  await page(1);
 }catch{fail()}
}
