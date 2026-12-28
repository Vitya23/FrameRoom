'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const vm=require('node:vm'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=path.join(__dirname,'..');
async function check(source){
 const posted=[],port={
  postMessage(data){posted.push(data);},
  addEventListener(event,fn){assert.equal(event,'message');this.receive=fn;}
 };
 function start(top=true,href='http://127.0.0.1:57861/test/'){
  const window={chrome:{webview:port},addEventListener(type,fn){assert.equal(type,'click');this.click=fn;}};
  window.top=top?window:{};
  vm.runInNewContext(source,{window,location:{href},navigator:{userActivation:{isActive:true}},
   Uint8Array,btoa,crypto:require('node:crypto').webcrypto,DOMException,setTimeout});
  return window;
 }
 assert(!start(false).FrameChannelDownload);
 assert(!start(true,'http://127.0.0.1:57861/other/').FrameChannelDownload);
 const win=start(),open=win.FrameChannelDownload,click=()=>win.click({isTrusted:true});
 function reply(command,state='ok'){
  const [tag,proof,id,seq,...payload]=posted.shift().split(' ');
  assert.equal(tag,'fr-ch');assert.equal(proof,'test');assert.match(id,/^[0-9a-f]{32}$/);
  assert.equal(payload.join(' '),command);
  port.receive({data:'fr-ch-ack '+id+' '+seq+' '+state});
 }
 await assert.rejects(open('no',1));
 win.click({isTrusted:false});
 await assert.rejects(open('no',1));
 click();
 await assert.rejects(open('no',8589934593));
 assert(!posted.length);
 const done=open('large file',8589934592);
 reply('open 8589934592 large file');
 const sink=await done;
 click();
 await assert.rejects(open('busy',1));
 await assert.rejects(sink.write(new Uint8Array(12289)));
 const chunk=Buffer.alloc(12288,210),write=sink.write(chunk);
 await assert.rejects(sink.write(chunk));
 assert(posted[0].length<16500);
 reply('write '+chunk.toString('base64'));await write;
 const abort=sink.abort();
 reply('abort');await abort;
 await assert.rejects(sink.write(chunk));
 click();
 const cancel=open('discard',1);
 reply('open 1 discard','cancel');
 await assert.rejects(cancel,{name:'AbortError'});
 await assert.rejects(open('replay',1));
 click();
 const select=open('ok',1);
 reply('open 1 ok');
 const output=await select,last=output.write(new Uint8Array([42]));
 reply('write Kg==');await last;
 const close=output.close();reply('close');await close;
 await assert.rejects(output.close());
 assert(!posted.length);
 console.log('PASS WebView2 bridge, trusted gesture, exact origin, single writer, 12 KiB, 8 GiB, cancellation and close');
}
async function test(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'frameroom-channel-'));
 const library='Microsoft.Web.WebView2.Core.dll',dll=path.join(dir,library);
 const exe=path.join(dir,'ChannelDesktop.exe'),shim=path.join(dir,'bridge.js'),file=path.join(dir,'проверка.bin');
 const compiler=path.join(process.env.WINDIR,'Microsoft.NET','Framework64','v4.0.30319','csc.exe');
 const run=(cmd,args)=>execFileSync(cmd,args,{cwd:root,windowsHide:true,stdio:'inherit',timeout:35000});
 try{
  fs.copyFileSync(process.env.FR_PUSH_WEBVIEW2||path.join(root,'dist','desktop','native',library),dll);
  run(compiler,['/nologo','/optimize+','/warnaserror+','/platform:x64','/r:System.Windows.Forms.dll',
   '/r:System.Drawing.dll','/r:System.Web.Extensions.dll','/r:'+dll,'/out:'+exe,
   path.join(root,'src','ChannelDownload.cs'),path.join(__dirname,'ChannelDesktop.cs')]);
  run(exe,[shim]);
  assert.equal(fs.readFileSync(file+':Zone.Identifier','ascii'),'[ZoneTransfer]\r\nZoneId=3\r\n');
  console.log('PASS Windows Internet zone mark');
  await check(fs.readFileSync(shim,'utf8'));
 }finally{
  for(const name of [exe,shim,dll,file])if(fs.existsSync(name))fs.unlinkSync(name);
  fs.rmdirSync(dir);
 }
}
test().catch(error=>{console.error(error);process.exitCode=1;});
