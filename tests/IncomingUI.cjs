'use strict';
// Isolated UI fixture. No app profiles, account storage, sockets, real ticket,
// operating-system clipboard or device camera. Only the real DOM/CSS/QR code.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.FR_PW || 'playwright-core');
const decode = require('../app/mobile/vendor/jsQR.js');
const src = path.resolve(__dirname, '../app/stream');
const out = process.env.FR_INCOMING_OUT;
const origin = 'https://incoming.frameroom.invalid';
const addresses = ['LV,192.0.2.8,20242','LV,fd00::8,20243'];
const invitation = ['FRC1','a'.repeat(64),'b'.repeat(64),addresses.join(';')].join('|');
const doc = '<!doctype html><html lang="ru"><head><meta charset="utf-8">' +
 '<meta name="viewport" content="width=device-width,initial-scale=1">' +
 '<link rel="stylesheet" href="/fonts.css"><script defer src="/qrcode.js"></script>' +
 '<script defer src="/connect-ui.js"></script></head><body></body></html>';
const fonts = ['cyrillic','latin'].map(code => '@font-face{font-family:Onest;font-style:normal;font-weight:100 900;src:url("/assets/Onest-' +
 code + '.woff2") format("woff2");unicode-range:' + (code==='cyrillic'?'U+0400-052F':'U+0000-00FF') + '}').join('\n');
const failures = [];
async function setup(browser,android,width,height,dark=false){
 const ctx = await browser.newContext({viewport:{width,height},isMobile:android,hasTouch:android,
   serviceWorkers:'block',reducedMotion:'reduce'});
 await ctx.route('**/*',route=>{
   const url = new URL(route.request().url());
   const p = url.pathname;
   if(url.origin===origin){
     if(p==='/')return route.fulfill({body:doc,contentType:'text/html; charset=utf-8'});
     if(p==='/fonts.css')return route.fulfill({body:fonts,contentType:'text/css'});
     if(/^\/(?:connect-ui\.js|connect\.css|qrcode\.js|(?:stream\/)?assets\/(?:face-2\.webp|pattern\.svg|Onest-(?:cyrillic|latin)\.woff2))$/.test(p)){
       return route.fulfill({path:path.join(src,p.replace(/^\/(?:stream\/)?/,''))});
     }
   }
   failures.push('Unexpected resource requested');
   return route.abort();
 });
 const page=await ctx.newPage();
 page.setDefaultTimeout(3500);
 page.on('pageerror',err=>failures.push(err.name));
 await page.goto(origin+'/');
 await page.evaluate(({android,dark})=>{
   const state={platform:android?'android':'windows',phase:'setup',network:android?'wifi':'ethernet',
     initialized:true,canListen:true,canJoin:true,hosting:false,me:{name:'Лера',face:2},
     candidates:android?[]:[{kind:'lan',family:'ipv4'},{kind:'public',mobile:true,family:'ipv6'}]};
   const calls=[];
   window.consent=[];
   Object.defineProperty(navigator,'clipboard',{value:{async writeText(value){
     if(window.denyCopy)throw new Error('Clipboard unavailable');
     window.clipboardText=value;
   }}});
   let render;
   const api={
      observe(fn){render=fn;fn({...state});return ()=>{render=null;};},
      listen:()=>calls.push('listen'),scan:()=>calls.push('scan'),refresh(){},reset:()=>calls.push('reset'),
      meet:()=>calls.push('meet'),
      join(value){window.joined=value;calls.push('join');},
      setAllowLan(value){window.consent.push(value);window.patch({allowLan:value});return true;},
      checkComputer(done){if(state.meeting)throw new Error('No TCP checks during UDP meeting');done();},usbStatus(){},
      stats(){return {paths:['Wi-Fi'],rtt:27,restores:0,queued:0,sent:154,received:215,
        udpSent:state.udpSent,udpReceived:state.udpReceived};},
      report(){
        if(state.meeting)return {summary:[],note:'Проверка прямого UDP.',
          text:'FrameRoom Mesh · Встречное подключение\nПрямой UDP · проверка'};
        if(state.phase==='online')return {
          summary:[{type:'lan',family:'IPv4',detail:'На связи',ok:true}],
          note:'Защищённая связь с профилем подтверждена.',
          text:'FrameRoom Mesh\nЛокальная сеть · IPv4\nПрофили подтверждены'
        };
        return {summary:['Через VPN','Напрямую'].map(via=>({via,type:'lan',family:'IPv4',detail:'проверка'})),
         note:'Проверка',text:'Обезличенная диагностика'};},
      copyTicket:()=>calls.push('copy'),approve:()=>calls.push('approve')
   };
   window.patch=data=>{Object.assign(state,data);render({...state});};
   window.calls=calls;
   window.view=FrameConnectUI({api,css:'/connect.css',dark,onClose(){}});
 },{android,dark});
 await page.waitForFunction(()=>!!document.querySelector('#frame-connect').shadowRoot.querySelector('link').sheet);
 await page.evaluate(()=>document.fonts.ready);
 return {page,ctx,q:id=>page.locator('#frame-connect #'+id),
   patch:data=>page.evaluate(d=>window.patch(d),data)};
}
async function layout({q},phase){
 const issue = await q('conversation').evaluate(dialog=>{
   const body = dialog.querySelector('#welcome');
   if(body.scrollWidth>body.clientWidth+1)return 'horizontal overflow';
   const controls=[...dialog.querySelectorAll('button,input,canvas')].filter(c=>c.getClientRects().length);
   for(const control of controls){
     const a=control.getBoundingClientRect();
     if(a.left<-1||a.right>innerWidth+1||a.width<30||a.height<30)return control.id+' clipped';
     for(const other of controls){
       if(other===control)continue;
       const b=other.getBoundingClientRect();
       if(a.left<b.right-1&&a.right>b.left+1&&a.top<b.bottom-1&&a.bottom>b.top+1)
         return control.id+' overlaps '+other.id;
     }
   }
   return '';
 });
 assert.equal(issue,'',phase+' '+issue);
}
async function lanConsent(fixture,title,android,dark){
 const {page,q,patch}=fixture;
 const consent=q('allowLan');
 const network=android?'wifi':'ethernet';
 const vpn=android?{network:'vpn'}:{dialVpn:true};
 const idle={network,dialVpn:false};
 const capture=async state=>{
   if(!out||dark)return;
   await q('welcome').evaluate(w=>{w.getRootNode().activeElement?.blur();w.scrollTop=0;});
   const name=(android?'Android':'Windows')+'-vpn-'+state+'.png';
   await page.screenshot({path:path.join(out,name),animations:'disabled'});
 };
 assert(await consent.isHidden());
 await patch(vpn);
 assert(await consent.isHidden(),'no consent switch on unsupported clients');
 await patch({...idle,lanWithVpn:true});
 assert(await consent.isHidden(),'no VPN and nothing to revoke');
 await patch({...vpn,lanAvailable:android,listenIssue:android?'У VPN нет подходящего адреса для приёма.':''});
 assert(await consent.isVisible());
 assert.equal(await consent.getAttribute('role'),'switch');
 assert.equal(await consent.getAttribute('aria-checked'),'false');
 assert.match(await q('lanHint').textContent(),/рядом.*одной сети.*вне VPN.*шифрованием.*трафик.*через интернет включать не нужно/);
 if(android)assert((await consent.boundingBox()).y>(await q('listen').boundingBox()).y);
 assert.deepEqual(await page.evaluate(()=>window.consent),[]);
 if(android){
   assert(await q('listen').isDisabled());
   assert(await q('join').isEnabled());
   assert.match(await q('netHint').textContent(),/Локальная связь при VPN выключена/);
 }else{
   assert.match(await q('dialHint').textContent(),/только через VPN/);
 }
 await layout(fixture,title+' default LAN permission');
 await capture('off');
 const reason='В общей сети можно включить «Локальная связь при VPN» в окне приглашения.';
 await patch({phase:'connecting',waitingNetwork:true,error:reason});
 assert(await consent.isHidden());
 assert.equal(await q('setupNote').textContent(),reason);
 assert.match(await q('pathHint').textContent(),/Сначала.*TCP.*приглашения/);
 await patch({phase:'setup',waitingNetwork:false,error:''});
 if(android)await consent.tap();else await consent.press('Space');
 assert.deepEqual(await page.evaluate(()=>window.consent),[true]);
 assert.equal(await consent.getAttribute('aria-checked'),'true');
 await patch({listenIssue:''});
 assert(await q('listen').isEnabled());
 if(android)assert.match(await q('exposureText').textContent(),/адреса VPN и локальной сети/);
 else assert.match(await q('dialHint').textContent(),/прямую связь/);
 // A tap can scroll the narrow view. Its header stays fixed while controls
 // outside the scrollable area retain their layout boxes behind the header.
 await consent.scrollIntoViewIfNeeded();
 assert(await consent.evaluate(button=>{
   const b=button.getBoundingClientRect();
   return button.contains(button.getRootNode().elementFromPoint(b.left+b.width/2,b.top+b.height/2));
 }));
 await q('welcome').evaluate(w=>w.scrollTop=0);
 await layout(fixture,title+' allowed LAN permission');
 await capture('on');
 await q('inspectNetwork').click();
 assert.deepEqual(await q('routeRows').locator('strong').allTextContents(),
   ['Через VPN · Локальная сеть · IPv4','Напрямую · Локальная сеть · IPv4']);
 await q('closeLog').click();
 await patch({lanAvailable:false,lanTemporary:true});
 assert.match(await q('lanStatus').textContent(),/до закрытия окна/);
 if(android)assert.match(await q('exposureText').textContent(),/только через VPN/);
 await patch({phase:'opening',lanTemporary:false});
 assert(await consent.isHidden());
 await patch({phase:'setup',...idle});
 assert(await consent.isVisible(),'revoke after VPN disconnects');
 assert.equal(await consent.getAttribute('aria-checked'),'true');
 assert.match(await q('lanStatus').textContent(),/VPN выключен/);
 await consent.click();
 assert(await consent.isHidden());
 await patch({lanTemporary:true});
 assert.match(await q('setupNote').textContent(),/Не удалось сохранить выбор/);
 await patch({...vpn,lanTemporary:false});
 assert(await q('setupNote').isHidden());
 assert.equal(await consent.getAttribute('aria-checked'),'false');
 assert.deepEqual(await page.evaluate(()=>window.consent),[true,false]);
 assert.deepEqual(await page.evaluate(()=>window.calls),[]);
 await patch({...idle,lanWithVpn:false});
}
async function meeting(fixture,title,android,dark){
 const {page,q,patch}=fixture;
 const cut=await page.evaluate(()=>window.calls.length);
 // Deliberately expired, synthetic FRU2 content. The UI clock is controlled
 // independently so screenshots never contain a usable invitation.
 const ticket=['FRU2','1000000000','0'.repeat(64),'a'.repeat(87),addresses.join(';')].join('|');
 const answer=ticket.replace('a'.repeat(87),'b'.repeat(87));
 const shot=async name=>{
   await q('welcome').evaluate(w=>{w.getRootNode().activeElement?.blur();w.scrollTop=0;});
   await layout(fixture,title+' '+name);
   if(out&&!dark)await page.screenshot({path:path.join(out,(android?'Android':'Windows')+'-'+name+'.png'),
     animations:'disabled'});
 };
 assert(await q('meet').isHidden());
 await patch({meetVersion:1,canJoin:true,canListen:true,pathVersion:1});
 await shot('meet-setup');
 await patch({network:android?'mobile':'ethernet',canListen:false,listenIssue:'Нет публичного адреса для входящей связи.'});
 assert(await q('listen').isHidden());
 assert(await q('meet').isEnabled());
 assert.match(await q('meetCaption').textContent(),/Прямой UDP без работающего TCP/);
 await q('meet').click();
 await patch({meeting:true,phase:'opening'});
 assert(await q('meet').isHidden());
 await patch({phase:'ticket',ticket,expires:Date.now()+120000,meetPaired:false});
 await shot('meet');
 assert(await q('copyTicket').isVisible());
 assert(await q('ticket').isVisible());
 assert.equal(await q('ticket').getAttribute('type'),'password');
 assert.equal(await q('scan').isVisible(),android);
 assert.match(await q('subtitle').textContent(),/отсканировать.*встречный код/);
 const [pixels,w]=await q('qr').evaluate(c=>[Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data),c.width]);
 assert(decode(Uint8ClampedArray.from(pixels),w,w)?.data===ticket);
 await q('copyTicket').click();
 assert.equal(await q('codeContent').inputValue(),'');
 if(android){
   await q('scan').click();
   await patch({notice:'Сканирование отменено.'});
   assert.equal(await q('setupNote').textContent(),'Сканирование отменено.');
 }else{
   assert(await page.evaluate(expected=>window.clipboardText===expected,ticket));
   await page.evaluate(()=>window.denyCopy=true);
   await q('copyTicket').click();
   assert(await q('codeContent').evaluate((el,expected)=>el.value===expected&&el.selectionStart===0&&el.selectionEnd===expected.length,ticket));
   await q('revealCode').click();
   assert.equal(await q('codeContent').inputValue(),'');
   assert.equal(await q('copyFeedback').textContent(),'');
 }
 await q('join').click();
 assert.match(await q('setupNote').textContent(),/встречный код/);
 await q('ticket').fill(' '+answer+' ');
 await q('ticket').press('Enter');
 assert(await page.evaluate(value=>window.joined===value,answer));
 await patch({error:'Проверьте ответный код.',notice:''});
 assert.equal(await q('setupNote').textContent(),'Проверьте ответный код.');
 await patch({meetPaired:true,error:'',notice:'Проверяем прямой UDP…'});
 assert.equal(await q('ticket').inputValue(),'');
 for(const id of ['ticket','join','scan','pathHint'])assert(await q(id).isHidden());
 for(const id of ['qr','copyTicket','revealCode'])assert(await q(id).isVisible());
 await shot('meet-paired');
 await q('inspectNetwork').click();
 assert.doesNotMatch(await q('networkLog').innerText(),/TCP|TLS|FRC1|FRU2|192\.0\.2/);
 assert.match(await q('networkResult').inputValue(),/Встречное подключение.*\nПрямой UDP/);
 assert.doesNotMatch(await q('networkResult').inputValue(),/TCP|TLS|FRC1|FRU2|192\.0\.2/);
 await q('closeLog').click();
 await patch({meetPaired:false,notice:''});
 await q('ticket').fill(answer);
 await q('revealCode').click();
 await patch({expires:Date.now()-1});
 for(const id of ['qr','ticket','join','scan'])assert(await q(id).isHidden());
 for(const id of ['copyTicket','revealCode'])assert(await q(id).isDisabled());
 for(const id of ['ticket','codeContent'])assert.equal(await q(id).inputValue(),'');
 assert.match(await q('setupNote').textContent(),/истекло/);
 await q('cancel').click();
 await patch({phase:'setup',canListen:true,meeting:false,listenIssue:'',ticket:'',expires:0});
 assert(await q('meet').isVisible());
 assert(await q('ticket').isVisible());
 assert.equal(await q('joinLabel').textContent(),'Подключиться');
 assert.equal(await q('scan').isVisible(),android);
 assert.deepEqual(await page.evaluate(start=>window.calls.slice(start),cut),
   android?['meet','copy','scan','join','reset']:['meet','join','reset']);
 // A friend can also initiate using the original input on the setup sheet.
 await q('ticket').fill(answer);
 await q('join').click();
 await patch({meeting:true,phase:'ticket',ticket,expires:Date.now()+120000,meetPaired:true});
 assert(await q('ticket').isHidden());
 assert(await q('qr').isVisible());
 await patch({phase:'connecting',waitingNetwork:true});
 assert(await q('pathHint').isHidden());
 assert(await q('qr').isHidden());
 await patch({phase:'confirm',waitingNetwork:false,code:'012345'});
 assert(await q('approve').isEnabled());
 await patch({phase:'waiting'});
 assert(await q('approve').isHidden());
 await patch({phase:'online',peer:{},ticket:'',code:'',route:'Защищённый UDP',reverse:'active',udp:'active'});
 await page.evaluate(()=>window.view.details());
 assert(await q('detailReverse').isHidden());
 assert.equal(await q('detailUdp').textContent(),'На связи');
 await q('inspectActive').click();
 assert(await q('diagnosticReverse').isHidden());
 assert.doesNotMatch(await q('networkLog').innerText(),/TCP|TLS/);
 await q('closeLog').click();
 await q('dismissDetails').click();
 await patch({meeting:false,meetVersion:0});
}
async function paths(fixture,title,android,dark){
 const {page,q,patch}=fixture;
 const capture=async(id,name)=>{
   const dialog=q(id);
   assert(await dialog.evaluate(d=>{
     if(d.scrollWidth>d.clientWidth+1)return false;
     const bounds=d.getBoundingClientRect();
     if(bounds.left<0||bounds.right>innerWidth+1||bounds.top<0||bounds.bottom>innerHeight+1)return false;
     return [...d.querySelectorAll('.pathStatus div')].every(row=>{
       if(row.hidden)return true;
       const [a,b]=[...row.children].map(el=>el.getBoundingClientRect());
       return a.right<b.left && a.left>=bounds.left && b.right<=bounds.right;
     });
   }),title+' '+name+' dialog layout');
   if(out&&!dark)await dialog.screenshot({path:path.join(out,(android?'Android':'Windows')+'-'+name+'.png'),
     animations:'disabled'});
 };
 await patch({phase:'online',peer:{},route:'Локальная сеть · IPv4',pathVersion:0,reverse:'active',udp:'active'});
 await page.evaluate(()=>window.view.details());
 assert(await q('detailPaths').isHidden(),'old client must not show status');
 await patch({pathVersion:1,reverse:'off',udp:'off'});
 assert(await q('detailPaths').isHidden());
 await patch({reverse:'checking'});
 assert.equal(await q('detailReverse').textContent(),'Проверяем…');
 assert(await q('detailUdp').isHidden());
 await patch({reverse:'ready',udp:'active',udpSent:137,udpReceived:189});
 assert.equal(await q('detailReverse').textContent(),'В резерве');
 assert.equal(await q('detailUdp').textContent(),'Передаёт звук');
 await capture('details','paths');
 await q('inspectActive').click();
 assert.equal(await q('diagnosticReverse').textContent(),'В резерве');
 assert.equal(await q('diagnosticUdp').textContent(),'Передаёт звук');
 assert.match(await q('udpCounts').textContent(),/отправлено\s137.*получено\s189/);
 await capture('networkLog','diagnostics');
 // UI state must remain current even when the copyable report has a selection.
 await q('networkResult').evaluate(el=>el.setSelectionRange(0,5));
 await patch({reverse:'active',udp:'lost'});
 assert.equal(await q('diagnosticReverse').textContent(),'Основной');
 assert.equal(await q('diagnosticUdp').textContent(),'Связь потеряна');
 assert.equal(await q('networkResult').evaluate(el=>el.selectionEnd),5);
 await patch({udp:'ready',reverse:'unavailable',udpSent:0,udpReceived:0});
 assert.equal(await q('diagnosticReverse').textContent(),'Недоступен');
 assert.equal(await q('diagnosticUdp').textContent(),'Готов');
 assert(await q('udpCounts').isHidden());
 await patch({reverse:'off',udp:'checking',udpSent:'invalid',udpReceived:23});
 assert(await q('diagnosticReverse').isHidden());
 assert(await q('udpCounts').isHidden());
 await patch({udp:'invalid'});
 assert(await q('diagnosticPaths').isHidden());
 assert.equal(await q('diagnosticUdp').textContent(),'');
 await patch({udp:'active',reverse:'active',pathVersion:0});
 assert(await q('diagnosticPaths').isHidden());
 assert(await q('detailPaths').isHidden());
 await q('closeLog').click();
 await q('dismissDetails').click();
}
async function run(){
 if(out)fs.mkdirSync(out,{recursive:true});
 const browser=await chromium.launch({headless:true,...(process.env.FR_CHROME?{executablePath:process.env.FR_CHROME}:{channel:'chrome'}),
   args:['--disable-background-networking']});
 try{
   for(const [android,width,height,dark] of [[true,390,844,false],[false,1180,800,false],[true,320,568,true],[false,800,600,true]]){
     const fixture=await setup(browser,android,width,height,dark);
     const {ctx,page,q,patch}=fixture;
     const title=(android?'Android':'Windows')+' '+width;
     assert(await q('pathHint').isHidden());
     await patch({pathVersion:1,reverse:'off',udp:'off'});
     assert.match(await q('pathHint').textContent(),/подтверждения профилей.*обратное TLS.*прямой UDP/);
     await layout(fixture,title+' setup');
     assert(await q('listen').isEnabled());
     assert(await q('ticket').isVisible());
     assert.equal(await q('ticket').getAttribute('type'),'password');
     assert.equal(await q('scan').isVisible(),android);
     const first=await page.evaluate(()=>[...document.querySelector('#frame-connect').shadowRoot.querySelectorAll('.steps button')]
       .find(el=>el.getClientRects().length)?.id);
     assert.equal(first,android?'scan':'listen');
     if(out&&!dark){
       await q('welcome').evaluate(w=>w.getRootNode().activeElement?.blur());
       await page.screenshot({path:path.join(out,android?'Android-setup.png':'Windows-setup.png'),animations:'disabled'});
     }
     await lanConsent(fixture,title,android,dark);
     if(android){
       await q('scan').click();
       await patch({network:'mobile'});
       assert.match(await q('exposureText').textContent(),/публичному/);
       await patch({network:'vpn',listenIssue:'VPN не разрешает входящие соединения.'});
       assert(await q('listen').isDisabled());
       assert(await q('join').isEnabled());
       assert.match(await q('netHint').textContent(),/VPN/);
       await patch({listenIssue:''});
       assert.match(await q('exposureText').textContent(),/VPN/);
       await patch({network:'wifi'});
     }else{
       await patch({dialVpn:true});
       assert.match(await q('dialHint').textContent(),/VPN/);
       await patch({dialVpn:false});
     }
     await q('ticket').fill('  '+invitation+'  ');
     if(android)await q('join').click();else await q('ticket').press('Enter');
     assert(await page.evaluate(value=>window.joined===value,invitation));
     await patch({phase:'connecting'});
     assert.equal(await q('ticket').inputValue(),'');
     await patch({phase:'setup'});
     await q('listen').click();
     await patch({phase:'ticket',hosting:true,ticket:invitation,expires:Date.now()+120000});
     assert(await q('pathHint').isHidden());
     await layout(fixture,title+' QR');
     assert.equal(await q('copyTicket').isVisible(),android);
     assert.equal(await q('codeContent').inputValue(),'');
     const [pixels,w]=await q('qr').evaluate(c=>[Array.from(c.getContext('2d').getImageData(0,0,c.width,c.height).data),c.width]);
     assert(decode(Uint8ClampedArray.from(pixels),w,w)?.data===invitation);
     if(android){
       await q('copyTicket').click();
       assert.equal(await q('codeContent').inputValue(),'');
     }
     await q('revealCode').click();
     assert((await q('codeContent').inputValue())===invitation);
     await patch({expires:Date.now()-1});
     assert(!await q('qr').isVisible());
     assert(await q('revealCode').isDisabled());
     if(android)assert(await q('copyTicket').isDisabled());
     assert.equal(await q('codeContent').inputValue(),'');
     await q('cancel').click();
     await patch({phase:'setup',hosting:false,canListen:!android,canJoin:android,ticket:'',expires:0});
     assert.equal(await q('listen').isVisible(),!android);
     assert.equal(await q('ticket').isVisible(),android);
     assert(!await q('directionBreak').isVisible());
     assert.deepEqual(await page.evaluate(()=>window.calls),android?['scan','join','listen','copy','reset']:['join','listen','reset']);
     await meeting(fixture,title,android,dark);
     await paths(fixture,title,android,dark);
     await page.evaluate(()=>window.view.destroy());
     assert(!await page.locator('#frame-connect').count());
     await ctx.close();
     console.log('PASS '+title+' setup, VPN LAN consent and revocation, join, QR, copy handling, expiry, legacy controls, reverse TLS, direct UDP, FRU2 and diagnostics');
   }
   assert.deepEqual(failures,[]);
   console.log('PASS no external resources or page errors');
 }finally{await browser.close();}
}
run().catch(error=>{console.error(error.stack?.slice(0,1200));process.exitCode=1;});
