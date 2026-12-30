'use strict';
// Local Windows + Android fixtures. Exercise the actual chat UI on both
// sides, including a third speaker and per-message actions.
const assert=require('node:assert/strict'),path=require('node:path');
const {openClients}=require('./ClientHarness.cjs'),{guest}=require('./AndroidFull.cjs');
const q=(p,s)=>p.locator('#frameLumo '+s).first();
const act=(p,k,scope='',val='')=>q(p,scope+' [data-do="'+k+'"]'+(val?'[data-val="'+val+'"]':'')+':visible').click();
const modal=(p,k)=>act(p,k,'#dialog[open]');
const nav=(p,v)=>act(p,'navigate','.navlist',v);
async function run(){
 const {browser,server,participant,errors}=await openClients();
 const setup=async(mobile,name)=>{
  const web=mobile?process.env.FR_FULL_WEB:process.env.FR_DESKTOP_WEB;
  const p=await participant(name,{hybrid:true,friends:true,androidWeb:mobile?web:undefined});
  p.setDefaultTimeout(10000);
  await p.addInitScript(guest,mobile);
  await p.reload();
  await act(p,'setup');await p.fill('#nickname',name);
  await q(p,'[data-choose-face]').click();
  await act(p,'avatar','#profileFaces30',mobile?'5':name==='Даша'?'11':'3');
  await modal(p,'saveIdentity');await q(p,'.my-face .online').waitFor();
  if(mobile)await nav(p,'account');
  await nav(p,'friends');return p;
 };
 try{
  const [pc,phone,third]=await Promise.all([setup(false,'Саша'),setup(true,'Витя'),setup(false,'Даша')]);
  const trio=[pc,phone,third];
  const connect=async(a,b)=>{
   await act(a,'addfriend');await a.fill('#newName',await b.textContent('#codeText'));await modal(a,'saveName');
   await act(b,'filter','','sent');
   await q(b,'#friendList .pending30 [data-do=approveFriend]').click({timeout:35000});
   await require('./StudioRoutes.cjs').confirmFriend(b);
   for(const p of [a,b])await act(p,'filter','','all');
  };
  await connect(phone,pc);await connect(third,pc);await connect(phone,third);
  const shot=async(p,tag)=>{
   const dst=process.env.FR_LUMO_OUT;
   if(!dst)return;
   await p.mouse.move(0,0);await p.evaluate(()=>document.fonts.ready);
   await p.waitForTimeout(400);
   await (p===phone?p:q(p,'.main-chat')).screenshot({path:path.join(dst,tag+'.png'),animations:'disabled'});
  };
  const post=async(from,to,text)=>{
   await from.fill('#compose',text);await from.press('#compose','Enter');
   await q(to,'.history article:has-text("'+text+'")').waitFor();
  };
  await act(pc,'dm','.friend-row:has-text("Витя")');await act(phone,'dm','.friend-row:has-text("Саша")');
  await post(pc,phone,'Ты сегодня во сколько будешь?');
  await post(pc,phone,'Мы с Дашей уже в голосовом');
  await post(phone,pc,'Через пару минут');
  await post(phone,pc,'Сейчас наушники найду');
  if(process.env.FR_LUMO_OUT)await phone.waitForTimeout(4600);
  for(const p of [pc,phone]){
   assert.equal(await p.locator('#frameLumo .history article .avatarBtn,#frameLumo .history article .author30').count(),0);
   assert.equal(await p.locator('#frameLumo .history article .stamp30').count(),4);
   await shot(p,p===pc?'DMWindows':'DMAndroid');
  }
  console.log('PASS direct chats keep the header avatar and one timestamp per row');
  await act(pc,'newgroup');await pc.fill('#newName','Вечер с друзьями');await modal(pc,'saveName');
  await act(pc,'more','.chatHead');await act(pc,'addMembers','#popup');
  for(const name of ['Витя','Даша'])await q(pc,'#dialog [data-do=select]:has-text("'+name+'")').click();
  await modal(pc,'saveMembers');
  await act(phone,'list30');await nav(phone,'channels');await nav(third,'channels');
  for(const p of [phone,third]){await act(p,'room','.group-indent');await q(p,'#compose').waitFor();}
  await post(pc,phone,'Все на месте?');
  await post(pc,phone,'Давайте проверим звук');
  await post(pc,phone,'У меня теперь новый микрофон');
  await post(third,phone,'Слышу отлично');
  await post(third,phone,'Даже клавиатуру не слышно');
  await post(phone,pc,'Меня тоже хорошо слышно?');
  await post(pc,phone,'Да, всё чисто');
  await post(third,phone,'Тогда начинаем!');
  await post(phone,pc,'Я готов');
  await phone.waitForTimeout(800);
  for(const p of trio){
   await q(p,'.history article:nth-of-type(9)').waitFor();
   const data=await q(p,'.history').evaluate(h=>[...h.querySelectorAll('article')].map(row=>({
    author:row.querySelector('.author30')?.firstChild?.textContent||'',face:!!row.querySelector('.avatarBtn'),
    role:row.querySelector('.author30 .roleBadge30')?.textContent||'',
    moving:!!row.querySelector('.loop30'),mine:row.classList.contains('mine'),
    stamp:!!row.querySelector('time.stamp30'),text:row.querySelector('p')?.innerText
   })));
   assert.equal(data.length,9);
   assert(data.every(r=>r.stamp&&!r.moving&&(!r.mine||!r.face&&!r.author)));
   if(p===phone){
    assert.deepEqual(data.slice(0,5).map(r=>r.role),['Владелец','','','','']);
    console.log('Group layout',data.map(r=>[r.author,r.face,r.text]));
    assert.deepEqual(data.slice(0,5).map(r=>[r.author,r.face]),[['Саша',false],['',false],['',true],['Даша',false],['',true]]);
   }
   if(p!==third)await shot(p,p===pc?'GroupWindows':'GroupAndroid');
  }
  await q(pc,'#m-3').hover();await act(pc,'reply','#m-3');
  await post(pc,phone,'Вот и отлично');
  assert.match(await q(phone,'#m-9 .quote').innerText(),/Слышу отлично/);
  await phone.setViewportSize({width:320,height:668});
  await post(third,phone,'Проверяем перенос длинного сообщения на узком экране телефона. Даже когда в тексте есть оченьдлинноесловобезединогопробела.');
  await post(phone,pc,'Проверяем время и статус у сообщения, которое не помещается в одну строку');
  await phone.waitForTimeout(300);
  const overflow=await q(phone,'.history').evaluate(h=>h.scrollWidth-h.clientWidth);
  assert(overflow<2,'horizontal overflow '+overflow);
  const textOK=await q(phone,'.history').evaluate(h=>[...h.querySelectorAll('.bodyLine30')].every(row=>{
   const range=new Range();range.selectNodeContents(row.querySelector('p'));
   const time=row.querySelector('time').getBoundingClientRect();
   return Array.from(range.getClientRects()).every(box=>box.bottom<=time.top+1||box.right<time.left);
  }));
  assert(textOK,'message overlaps timestamp');
  console.log('PASS 3 clients, one static portrait at the end, one name at the start, no GIF in rows, 320px');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();server.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
