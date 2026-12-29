// One instance per unlocked FrameRoom identity. Keep media bridges in the
// top-level document and scope the messenger's DOM and styles to this host.
const abortController=new AbortController(),signal=abortController.signal;
const host=document.createElement('section');
host.id='frameLumo';host.hidden=true;
if(window.frameRoomAndroid)host.setAttribute('data-android','');
const root=host.attachShadow({mode:'open'});
root.innerHTML='<link rel="stylesheet" href="stream/lumo-v3.css"><div class="lm" id="frUI"><div id="app"></div><dialog id="dialog" aria-labelledby="dialogTitle"></dialog><div id="popup" hidden></div><div id="tooltip" role="tooltip" hidden></div><div id="toast" role="status" aria-live="polite"></div></div>';
const frUI=root.querySelector('#frUI');
const frMobile=!!window.frameRoomAndroid;
frUI.dataset.frDevice=document.documentElement.dataset.frDevice=frMobile?'android':'windows';
const styled=new Promise((resolve,reject)=>{
 const sheet=root.querySelector('link');
 sheet.onload=resolve;sheet.onerror=()=>reject(Error('Lumo stylesheet unavailable'));
});
document.body.append(host);
const listen=(node,type,fn,capture=false)=>node.addEventListener(type,fn,{signal,capture});
