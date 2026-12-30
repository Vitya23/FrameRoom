// Optional regeneration of the three bundled Android notification sounds.
// Render the same short, local effects as FrameRoom's sound preview.
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'app/lumo/sound-editor.js'),'utf8');
class OfflineAudioContext {
 constructor(channels,length,hz){this.sampleRate=hz;}
 createBuffer(channels,n){const y=new Float32Array(n);return {getChannelData:()=>y};}
}
const render=vm.runInNewContext(source.slice(0,source.indexOf('function clipCue('))+'\ncueWav',{Blob,OfflineAudioContext});
(async()=>{
 const dir=path.join(root,'mobile-android/res/raw');
 fs.mkdirSync(dir,{recursive:true});
 for(let style=0;style<3;style++){
  const cue=await render('direct',{style}).arrayBuffer();
  fs.writeFileSync(path.join(dir,'fr_cue'+(style+1)+'.wav'),new Uint8Array(cue));
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
