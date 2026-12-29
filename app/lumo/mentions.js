// The textarea contains ordinary readable text. Only an explicit choice
// attaches a profile ID to a range. Never infer recipients from pasted text.
const mentions=(()=>{
 const drafts=new Map(),unread=new Map(),bound=new WeakSet();
 let menu=null,suppressed=null;
 const label=i=>chatStore.clean(people[i]?.display||people[i]?.name,48)
   .replace(/[\r\n\t]+/g,' ').replace(/^@+/,'').trim()||people[i]?.tag;
 const token=i=>'@'+label(i);
 const matchesLabel=(s,i)=>s===token(i)||s===token(i)+'#'+people[i].tag;
 const start=(t,n)=>n===0||/[\s([{«„“"'—–]/u.test(t[n-1]);
 const word=c=>!!c&&/[\p{L}\p{M}\p{N}_@#]/u.test(c);
 const mine=m=>m.mentions?.some(v=>v.id===people[SELF].uid);
 function verified(text,ranges,r,targets){
  if(!Array.isArray(ranges)||ranges.length>32||!ranges.length)return [];
  const out=[];
  let end=0;
  for(const v of ranges){
   const {id,at,n}=v||{},i=byUid.get(id);
   if(i===undefined||!targets.includes(id)||(i!==SELF&&!r.people.includes(i))||
     !Number.isInteger(at)||at<end||!Number.isInteger(n)||n<2||n>64||at+n>text.length||
     !start(text,at)||word(text[at+n])||!matchesLabel(text.slice(at,at+n),i))continue;
   out.push({id,at,n});end=at+n;
  }
  return out;
 }
 function attach(r,b,ranges){
  const list=verified(b.text,ranges,r,b.targets);
  if(list.length)b.mentions=list;
 }
 function outgoing(k,text){
  if(text!==S.drafts[k])return;
  // Match the same leading whitespace/control removal as the wire text.
  return drafts.get(k)?.map(v=>({...v,at:chatStore.clean(text.slice(0,v.at)+'@',3001).length-1}));
 }
 function restore(k,text,ranges){
  const r=rooms[k];
  const list=verified(text,ranges,r,r.people.map(i=>people[i]?.uid));
  if(list.length)drafts.set(k,list);
 }
 function count(k,m,delta){
  if(!mine(m))return;
  const n=(unread.get(k)||0)+delta;
  if(n>0)unread.set(k,n);else unread.delete(k);
 }
 function badge(k){
  const n=unread.get(k)||0;
  return n?'<span class="badge mention-badge" aria-label="Непрочитанные упоминания · '+n+'" title="Упоминания · '+n+'">@</span>':'';
 }
 function html(m){
  if(!m.mentions?.length)return esc(m.text);
  let at=0,s='';
  for(const {id,at:pos,n} of m.mentions){
   const i=byUid.get(id);
   if(i===undefined||pos<at||pos+n>m.text.length)continue;
   const tip=i===SELF?'Упомянули вас':people[i].display+' · @'+people[i].tag;
   s+=esc(m.text.slice(at,pos))+'<button type="button" class="mention'+(i===SELF?' mention-self':'')+'" '+
     act('profile',i,tip)+'><span class="tag">'+esc(m.text.slice(pos,pos+n))+'</span></button>';
   at=pos+n;
  }
  return s+esc(m.text.slice(at));
 }
 function hide(){
  menu=null;
  const el=$('#compose'),list=$('#mentionList');
  if(list){list.hidden=true;list.replaceChildren();}
  el?.removeAttribute('aria-activedescendant');
  el?.setAttribute('aria-expanded','false');
 }
 function query(el){
  const pos=el.selectionStart,t=el.value;
  if(pos!==el.selectionEnd||!pos)return;
  const at=t.lastIndexOf('@',pos-1);
  if(at<0||pos-at>49||!start(t,at))return;
  const text=t.slice(at+1,pos).toLocaleLowerCase('ru');
  if(/[\r\n\t]/.test(text)||drafts.get(S.room)?.some(v=>v.at===at))return;
  const ids=here().people.filter(i=>i!==SELF&&people[i]&&
    (!text||label(i).toLocaleLowerCase('ru').includes(text)||people[i].tag.includes(text)));
  return ids.length?{k:S.room,at,pos,ids,text}:null;
 }
 function choose(index){
  if(!menu)return;
  menu.selected=index;
  const list=$('#mentionList');
  for(const [n,b] of Array.from(list.children).entries()){
   b.setAttribute('aria-selected',String(n===index));
   if(n!==index)continue;
   $('#compose').setAttribute('aria-activedescendant',b.id);
   if(b.offsetTop<list.scrollTop)list.scrollTop=b.offsetTop;
   else if(b.offsetTop+b.offsetHeight>list.scrollTop+list.clientHeight)
    list.scrollTop=b.offsetTop+b.offsetHeight-list.clientHeight;
  }
 }
 function render(el){
  const list=$('#mentionList');
  if(!el||!list){menu=null;return;}
  if(!bound.has(el)){
   bound.add(el);
   el.setAttribute('aria-controls','mentionList');
   el.setAttribute('aria-autocomplete','list');
   // Replace only the separator just added by pick(), in the original draft.
   // A paste, composition or moving the caret must preserve literal whitespace.
   el.addEventListener('beforeinput',e=>{
    const gap=el.mentionGap;
    el.mentionGap=null;
    if(gap&&gap.room===S.room&&gap.value===el.value&&gap.pos===el.selectionStart&&
       gap.pos===el.selectionEnd&&!e.isComposing&&e.inputType==='insertText'&&/^[.,!?;:…)\]}»]$/u.test(e.data||'')){
     el.selectionStart=gap.pos-1;
    }
    el.mentionSelection=[el.selectionStart,el.selectionEnd];
    el.mentionPlain=['insertFromPaste','insertFromDrop'].includes(e.inputType);
   });
   el.addEventListener('focus',()=>render(el));
   el.addEventListener('click',()=>{el.mentionGap=null;suppressed=null;render(el);});
   el.addEventListener('keyup',e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){el.mentionGap=null;render(el);}});
   el.addEventListener('blur',()=>{el.mentionGap=null;if(el===$('#compose'))hide();});
   // Keep focus and the textarea selection while a mouse chooses an option.
   list.addEventListener('mousedown',e=>e.preventDefault());
  }
  if(root.activeElement!==el||dialog.open||!chatStore.writable(here()))return hide();
  const q=query(el);
  if(!q||suppressed?.k===q.k&&suppressed.at===q.at&&suppressed.pos===q.pos&&suppressed.text===q.text)return hide();
  suppressed=null;
  const prior=menu?.k===q.k&&menu.at===q.at?menu.ids[menu.selected]:null;
  menu=q;
  const names=new Set(),duplicates=new Set();
  for(const i of q.ids){
   const name=label(i);
   if(names.has(name))duplicates.add(name);
   names.add(name);
  }
  list.innerHTML=q.ids.map(i=>{
   const name=label(i),tag=people[i].tag;
   return '<button type="button" class="entry" data-id="G05.claim" role="option" tabindex="-1" id="mention-'+i+'" '+
    act('mention',i,name+' · @'+tag)+'>'+ava(i,24)+'<span class="cut">'+esc(name)+'</span>'+
    (duplicates.has(name)?'<small>@'+esc(tag)+'</small>':'')+'</button>';
  }).join('');
  list.hidden=false;el.setAttribute('aria-expanded','true');
  applyStyles(list);choose(Math.max(0,q.ids.indexOf(prior)));
 }
 function edit(el){
  const k=S.room,old=S.drafts[k]||'',t=el.value,ranges=drafts.get(k),before=el.mentionSelection;
  const plain=el.mentionPlain;
  el.mentionSelection=null;el.mentionPlain=false;
  if(old===t&&!before)return;
  suppressed=null;
  if(ranges){
   // Preserve ranges before and after an edit, never a partially edited
   // token. Constrain the common prefix/suffix by the real selection so
   // two identical names cannot trade identities when one is deleted.
   let left=0,right=0;
   while(left<(before?.[0]??old.length)&&old[left]===t[left])++left;
   while(right<old.length-(before?.[1]??left)&&right<t.length-left&&
     old[old.length-1-right]===t[t.length-1-right])++right;
   const next=[];
   for(const v of ranges){
    if(v.at+v.n<=left)next.push(v);
    else if(v.at>=old.length-right)next.push({...v,at:v.at+t.length-old.length});
   }
   drafts.delete(k);restore(k,t,next);
   if(old===t)chatStore.schedule();
  }
  if(plain){suppressed=query(el);hide();}
  else render(el);
 }
 function pick(i){
  const el=$('#compose'),q=el&&query(el),k=S.room;
  if(!q||!menu||menu.k!==k||q.at!==menu.at||!q.ids.includes(i)||!chatStore.writable(here()))return hide();
  const same=here().people.some(j=>j!==i&&label(j)===label(i));
  const value=token(i)+(same?'#'+people[i].tag:'');
  if((drafts.get(k)?.length||0)>=32){hide();return toast('В одном сообщении можно сделать до 32 упоминаний.');}
  // Do not consume text after the caret when inserting before a word.
  const space=q.pos===el.value.length||word(el.value[q.pos])?' ':'';
  if(el.value.length-q.pos+q.at+value.length+space.length>3000){hide();return toast('В сообщении не хватает места для имени.');}
  hide();
  el.mentionSelection=[q.at,q.pos];
  el.setRangeText(value+space,q.at,q.pos,'end');
  el.mentionGap=space&&el.selectionEnd===el.value.length?{room:k,value:el.value,pos:el.selectionEnd}:null;
  saveDraft(el);
  const list=drafts.get(k)||[];
  list.push({id:people[i].uid,at:q.at,n:value.length});list.sort((a,b)=>a.at-b.at);
  drafts.set(k,list);chatStore.schedule();
  el.focus({preventScroll:true});hide();updateSend();
 }
 function key(e,el){
  if(!menu||e.isComposing||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey)return false;
  if(!['ArrowDown','ArrowUp','Enter','Tab','Escape'].includes(e.key))return false;
  const q=query(el);
  if(!q||q.at!==menu.at||q.k!==menu.k||q.pos!==menu.pos){hide();return false;}
  e.preventDefault();e.stopPropagation();
  if(e.key==='Escape'){suppressed=menu;hide();}
  else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   const n=menu.ids.length;choose((menu.selected+(e.key==='ArrowDown'?1:-1)+n)%n);
  }else pick(menu.ids[menu.selected]);
  return true;
 }
 return {attach,outgoing,restore,mine,count,badge,html,render,edit,key,pick,
   draft:k=>drafts.get(k),clear:k=>drafts.delete(k)};
})();
const mentionBadge=k=>mentions.badge(k);
