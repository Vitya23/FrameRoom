'use strict';
// Two isolated local profiles. No connection to a real directory or device.
const assert=require('node:assert/strict'),fs=require('node:fs');
const {openClients}=require('./ClientHarness.cjs');
async function run(){
 const {browser,server,participant,errors}=await openClients();
 const out=process.env.FR_LUMO_OUT;
 if(out)fs.mkdirSync(out,{recursive:true});
 const loc=(p,q)=>p.locator('#frameLumo '+q).first();
 const click=(p,q)=>loc(p,q).click();
 const action=(p,a,v)=>click(p,'[data-do="'+a+'"]'+(v?'[data-val="'+v+'"]':''));
 const show=(p,q)=>loc(p,q).waitFor();
 const hide=(p,q)=>loc(p,q).waitFor({state:'hidden'});
 const nav=(p,v)=>click(p,'.navlist [data-val="'+v+'"]');
 const tree='.channels-tree ',named=tree+'.channel-category.named',uncat=tree+'.uncategorized';
 const row=name=>'.channel-row:has-text("'+name+'")';
 async function create(name){
  const p=await participant(name);await action(p,'setup');await p.locator('#frameLumo [data-choose-face]').click();await action(p,'avatar',name==='Маша'?'3':'7');
  await p.fill('#nickname',name);await action(p,'saveIdentity');await p.waitForFunction(()=>!!window.discovery?.name);
  await nav(p,'friends');return p;
 }
 async function add(name,kind,category=false){
  await click(a,tree+'[data-do=newchannel]');await action(a,'kind',kind);await a.fill('#newName',name);
  if(category)await loc(a,'#channelCategory').selectOption({label:'Игры'});
  await action(a,'saveName');await show(b,tree+row(name));
 }
 let a,b,step='profiles';
 try{
  [a,b]=await Promise.all(['Маша','Максим'].map(create));
  await action(b,'addfriend');await b.fill('#newName',await a.textContent('#codeText'));await action(b,'saveName');
  await action(a,'filter','sent');await action(a,'approveFriend');await require('./StudioRoutes.cjs').confirmFriend(a);await action(a,'filter','all');await action(b,'filter','all');
  await show(b,'.friend-row .status.online');
  if(await a.locator('#frameLumo').getAttribute('data-theme')!=='night')await action(a,'theme');
  await nav(a,'channels');await nav(b,'channels');
  await action(a,'newgroup');await a.fill('#newName','Свои люди');await action(a,'saveName');
  await action(a,'more');await action(a,'addMembers');await click(a,'#dialog [data-do=select]:has-text("Максим")');
  await action(a,'saveMembers');await show(b,tree+row('Общий'));
  await a.fill('#compose','Собираемся в восемь');await a.press('#compose','Enter');
  await click(b,tree+row('Общий')+' .jump');await show(b,'.entry:has-text("Собираемся в восемь")');
  step='create';
  await click(a,'.groupCover [data-do=newCategory]');await a.fill('#categoryName','Игры');await action(a,'saveCategory');
  await show(b,named);assert.equal(await b.locator('#frameLumo [data-do=editCategory],#frameLumo [data-do=moveChannel]').count(),0);
  assert.equal(await loc(b,tree+row('Общий')).getAttribute('draggable'),null);
  await add('Кинозал','stream');await add('Игровая','voice',true);
  await show(b,named+' '+row('Игровая'));
  step='drag';
  await loc(a,uncat+' '+row('Общий')).dragTo(loc(a,named+' .category-toggle'));
  await show(b,named+' '+row('Общий'));
  step='move dialog';
  await click(a,named+' '+row('Общий')+' [data-do=moveChannel]');
  await loc(a,'#channelPosition').selectOption({index:0});await action(a,'saveChannelMove');
  for(const tab of [a,b])await show(tab,named+' .channel-section:nth-child(2) .channel-row:has-text("Общий")');
  step='fold locally and rename';
  await click(b,named+' .category-toggle');await hide(b,named+' .channel-row');await show(a,named+' .channel-row');
  await click(a,named+' [data-do=editCategory]');await a.fill('#categoryName','Вечерние игры');await action(a,'saveCategory');
  await show(b,named+' .category-toggle[aria-expanded=false]:has-text("Вечерние игры")');
  await click(a,named+' '+row('Общий')+' .jump');await show(a,'.entry:has-text("Собираемся в восемь")');
  if(out)await loc(a,'#app').screenshot({path:out+'/categories.png',animations:'disabled'});
  step='reload';
  await b.reload();await b.waitForFunction(()=>!!window.discovery?.name);await nav(b,'channels');
  await show(b,named+' .category-toggle[aria-expanded=false]');await click(b,named+' .category-toggle');
  await click(b,named+' '+row('Игровая')+' .jump');await show(b,'.dock');
  step='delete while connected';
  await click(a,named+' [data-do=editCategory]');await action(a,'deleteCategory');await action(a,'confirmDeleteCategory');
  await hide(b,named);await show(b,'.dock');await show(b,uncat+' '+row('Игровая'));await show(b,uncat+' '+row('Общий'));
  await click(b,uncat+' '+row('Общий')+' .jump');await show(b,'.entry:has-text("Собираемся в восемь")');
  await click(b,'.voiceDeck [data-do=leave]');await click(b,'#dialog [data-do=mediaHang]');await hide(b,'.voiceDeck');
  assert.deepEqual(errors,[]);console.log('Categories OK: ownership, drag, position, local folding, encrypted reload, rename and delete while in voice, history retained');
 }catch(error){throw Error(step+' '+error.stack.slice(0,700));}
 finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});
