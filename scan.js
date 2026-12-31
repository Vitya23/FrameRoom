// Account QR recognition is local. No camera or token data leaves this scanner
// except the requested pairing ticket returned to the open account sheet.
'use strict';
window.FrameScanLogin=async function(parent,owner,signal){
 if(signal.aborted)return '';
 const error=userMessage=>({userMessage});
 if(!window.isSecureContext||!navigator.mediaDevices?.getUserMedia||typeof window.jsQR!=='function')
  throw error('Камера недоступна. Введите код с компьютера вручную.');
 const reader=document.createElement('dialog');
 reader.className='pwaLoginScan30';
 reader.setAttribute('aria-labelledby','pwaScanTitle30');
 reader.innerHTML='<h2 id="pwaScanTitle30">Наведите камеру на QR-код</h2>'+
  '<video autoplay playsinline muted aria-label="Изображение с камеры"></video>'+
  '<p role="status">Открываем камеру…</p>'+
  '<button type="button" class="secondary" data-stop-scan>Отмена</button>';
 const video=reader.querySelector('video'),status=reader.querySelector('p');
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d',{willReadFrequently:true});
 if(!ctx)throw error('Сканер недоступен. Введите код с компьютера вручную.');
 const stop=camera=>camera?.getTracks().forEach(track=>track.stop());
 const events=new AbortController(),opts={signal:events.signal};
 let stream,timer,timeout;
 return new Promise((resolve,reject)=>{
  function done(token='',message=''){
   if(events.signal.aborted)return;
   events.abort();clearTimeout(timer);clearTimeout(timeout);
   video.pause();video.srcObject=null;stop(stream);
   canvas.width=canvas.height=0;
   if(reader.open)reader.close();
   reader.remove();
   if(message)reject(error(message));else resolve(token);
  }
  const cancel=()=>done();
  const failed=()=>done('','Не удалось открыть камеру. Проверьте разрешение или введите код вручную.');
  const prefix=owner?'FR4-':'FR3-';
  function read(){
   if(events.signal.aborted)return;
   if(!reader.open||!parent.open||document.hidden)return cancel();
   const w=video.videoWidth,h=video.videoHeight;
   if(video.readyState>=2&&w&&h){
    try{
     // Decode the same central square as the preview.
     const side=Math.min(w,h),s=Math.min(side,640);
     if(canvas.width!==s)canvas.width=canvas.height=s;
     ctx.drawImage(video,(w-side)/2,(h-side)/2,side,side,0,0,s,s);
     const code=window.jsQR(ctx.getImageData(0,0,s,s).data,s,s,{inversionAttempts:'dontInvert'})?.data;
     if(code?.startsWith(prefix)&&/^FR[34]-[A-Za-z0-9_-]{43}$/.test(code))return done(code);
     if(code)status.textContent=owner?'На ПК выберите «Войти по QR» и покажите новый код.':'На ПК выберите «Связанные устройства» → «Связать телефон».';
    }catch{return failed();}
   }
   timer=setTimeout(read,180);
  }
  signal.addEventListener('abort',cancel,opts);
  window.addEventListener('pagehide',cancel,opts);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel();},opts);
  reader.addEventListener('cancel',e=>{e.preventDefault();cancel();},opts);
  reader.addEventListener('keydown',e=>{if(e.key==='Escape')e.stopPropagation();},opts);
  reader.addEventListener('close',cancel,opts);
  reader.querySelector('button').addEventListener('click',cancel,opts);
  parent.append(reader);
  try{
   reader.showModal();
   timeout=setTimeout(()=>done('','Сканирование завершено. Повторите попытку с новым кодом или введите его вручную.'),120000);
   navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}})
    .then(async camera=>{
     // iOS may settle the permission dialog after cancellation or navigation.
     if(events.signal.aborted)return stop(camera);
     stream=camera;
     for(const track of camera.getVideoTracks())track.addEventListener('ended',failed,opts);
     video.muted=true;video.srcObject=camera;
     await video.play();
     if(events.signal.aborted)return;
     status.textContent='Поместите QR-код с экрана ПК в центр кадра.';
     read();
    }).catch(failed);
  }catch{failed();}
 });
};
